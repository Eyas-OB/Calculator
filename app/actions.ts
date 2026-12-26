"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireOwner, SESSION_COOKIE } from "@/lib/auth";
import { db } from "@/lib/db";
import { listTikTokChannels } from "@/lib/platforms/buffer";
import { fileInfo, removeFiles, signedUpload } from "@/lib/storage";
import { isPlatform, MAX_BYTES, PLATFORMS, textErrors, videoErrors, type Platform } from "@/lib/types";

export type FileFacts = { setKey: string; name: string; type: string; size: number; width: number; height: number; duration: number; sha256: string };
/** Actions with a form return this through useActionState. */
export type Result = { error?: string; ok?: string } | null;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PATH = /^([a-z0-9_]{1,40})\/[0-9a-f-]{36}\.(mp4|mov)$/;
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function id(f: FormData, k = "id"): string {
  const v = text(f, k);
  if (!UUID.test(v)) throw new Error("Bad id");
  return v;
}
const refresh = () => revalidatePath("/", "layout");
const message = (e: unknown) => { const m = (e as Error).message ?? "Something went wrong."; return m.charAt(0).toUpperCase() + m.slice(1); };

async function checkFile(f: FileFacts): Promise<string | null> {
  const errors = videoErrors(f);
  if (errors.length) return errors.join(" ");
  if (!/^[0-9a-f]{64}$/.test(f.sha256)) return "Could not fingerprint the file.";
  const [r] = await db()`select exists (select 1 from poster.sets where key = ${f.setKey}) as set_ok,
    (select title from poster.videos where sha256 = ${f.sha256}) as dupe`;
  if (!r.set_ok) return "Pick a set first.";
  if (r.dupe) return `Already uploaded as "${r.dupe}".`;
  return null;
}

/** Step 1 of an upload: returns a one-time address the browser sends the file to. */
export async function startUpload(f: FileFacts): Promise<{ error: string } | { url: string; path: string }> {
  await requireOwner();
  const error = await checkFile(f);
  if (error) return { error };
  const path = `${f.setKey}/${randomUUID()}.${f.type === "video/quicktime" ? "mov" : "mp4"}`;
  return { url: await signedUpload(path), path };
}

/** Step 2: the file has arrived, so record it as waiting for approval. */
export async function finishUpload(path: string, f: FileFacts): Promise<{ error: string } | { ok: true }> {
  await requireOwner();
  if (PATH.exec(path)?.[1] !== f.setKey) return { error: "Bad file path." };
  const error = await checkFile(f);
  if (error) return { error };
  const info = await fileInfo(path);
  if (!info || info.size !== f.size || info.size > MAX_BYTES) return { error: "The upload did not finish. Try again." };
  const title = f.name.replace(/\.[^.]+$/, "").replace(/[_<>]+/g, " ").trim().slice(0, 100) || "Untitled";
  try {
    await db()`insert into poster.videos (set_key, storage_path, sha256, title, duration_seconds, width, height, size_bytes)
      values (${f.setKey}, ${path}, ${f.sha256}, ${title}, ${f.duration}, ${f.width}, ${f.height}, ${f.size})`;
  } catch (e) {
    return { error: message(e) };
  }
  refresh();
  return { ok: true };
}

/** Fields: id, title, caption_<platform>, made_for_kids (yes/no), ai_generated (yes/no), and intent (save/approve). */
export async function saveDraft(_: Result, f: FormData): Promise<Result> {
  await requireOwner();
  const videoId = id(f);
  const title = text(f, "title");
  const captions: Partial<Record<Platform, string>> = {};
  for (const p of PLATFORMS) { const c = text(f, `caption_${p}`); if (c) captions[p] = c; }
  const errors = textErrors(title, captions);
  if (errors.length) return { error: errors.join(" ") };
  const answer = (k: string) => { const v = text(f, k); return v === "yes" ? true : v === "no" ? false : null; };
  const sql = db();
  try {
    const saved = await sql`update poster.videos set title = ${title}, captions = ${sql.json(captions)}, made_for_kids = ${answer("made_for_kids")}, ai_generated = ${answer("ai_generated")}
      where id = ${videoId} and approved_at is null returning id`;
    if (!saved.length) return { error: "This video was already approved." };
    if (text(f, "intent") !== "approve") { refresh(); return { ok: "Saved." }; }
    const [r] = await sql`select poster.approve_video(${videoId})::text as day`;
    refresh();
    return { ok: `Approved for ${r.day}.` };
  } catch (e) {
    return { error: message(e) };
  }
}

/** Approves every saved draft that is ready, oldest first. The rest stay put with a reason. */
export async function approveAll(_: Result, _f: FormData): Promise<Result> {
  await requireOwner();
  const drafts = await db()`select id, title from poster.videos where approved_at is null order by created_at`;
  let done = 0;
  const problems: string[] = [];
  for (const d of drafts) {
    try { await db()`select poster.approve_video(${d.id})`; done++; } catch (e) { problems.push(`"${d.title}": ${message(e)}`); }
  }
  refresh();
  return { ok: done ? `Approved ${done}.` : undefined, error: problems.length ? problems.join(". ") : undefined };
}

/** Throws away a video that was never approved. */
export async function discardDraft(f: FormData): Promise<void> {
  await requireOwner();
  const [v] = await db()`delete from poster.videos where id = ${id(f)} and approved_at is null returning storage_path`;
  if (v) await removeFiles([v.storage_path]).catch((e) => console.error(e)); // the daily job sweeps up leftovers
  refresh();
}

/**
 * Fields: id, intent.
 *   cancel: never post it. For needs_check this means "I looked, it is not live, and leave it".
 *   retry:  post it again. For needs_check this requires confirm=not_live.
 *   live:   it is live. Optional url.
 */
export async function resolvePost(_: Result, f: FormData): Promise<Result> {
  await requireOwner();
  const postId = id(f);
  const sql = db();
  let rows;
  switch (text(f, "intent")) {
    case "cancel":
      rows = await sql`update poster.posts set status = 'cancelled' where id = ${postId} and status in ('queued', 'failed', 'needs_check') returning id`;
      break;
    case "retry":
      if (text(f, "confirm") !== "not_live") return { error: "First confirm that you looked and it is not live." };
      rows = await sql`update poster.posts set status = 'queued', attempts = 0, step = null, step_data = '{}', remote_id = null, next_attempt_at = now(), started_at = null, last_error = null
        where id = ${postId} and status in ('failed', 'needs_check') returning id`;
      break;
    case "live": {
      const url = text(f, "url");
      if (url && !/^https:\/\//.test(url)) return { error: "The link must start with https://" };
      rows = await sql`update poster.posts set status = 'published', published_at = coalesce(started_at, now()), remote_url = ${url || null}, last_error = null
        where id = ${postId} and status = 'needs_check' returning id`;
      break;
    }
    default: return { error: "Unknown action." };
  }
  refresh();
  return rows.length ? { ok: "Done." } : { error: "That post changed in the meantime. Reload the page." };
}

/** Field: name. Makes the set with four empty account slots. */
export async function addSet(_: Result, f: FormData): Promise<Result> {
  await requireOwner();
  const name = text(f, "name");
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (!key || name.length > 60) return { error: "Give the set a name of up to 60 letters or numbers." };
  try {
    await db().begin(async (sql) => {
      await sql`insert into poster.sets (key, name) values (${key}, ${name})`;
      for (const p of PLATFORMS) await sql`insert into poster.channels (set_key, platform, publish_via) values (${key}, ${p}, ${p === "tiktok" ? "buffer" : "direct"})`;
    });
  } catch (e) {
    return { error: (e as { code?: string }).code === "23505" ? "There is already a set with that name." : message(e) };
  }
  refresh();
  return { ok: `Added ${name}.` };
}

/** Fields: id, post_time (HH:MM, Chicago). Moves that account's waiting posts too. */
export async function setPostTime(_: Result, f: FormData): Promise<Result> {
  await requireOwner();
  const channel = id(f), time = text(f, "post_time");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "Pick a time." };
  await db().begin(async (sql) => {
    await sql`update poster.channels set post_time = ${time}::time where id = ${channel}`;
    await sql`update poster.posts set scheduled_for = (post_date + ${time}::time) at time zone 'America/Chicago'
      where channel_id = ${channel} and status = 'queued' and attempts = 0 and scheduled_for > now()`;
  });
  refresh();
  return { ok: "Time saved." };
}

/** Fields: id, active (true/false). */
export async function setActive(f: FormData): Promise<void> {
  await requireOwner();
  await db()`update poster.channels set active = ${text(f, "active") === "true"} where id = ${id(f)} and external_id is not null`;
  refresh();
}

/** TikTok accounts found in Buffer, for the picker on the accounts page. */
export async function tiktokChoices(): Promise<{ choices: { id: string; handle: string; disconnected: boolean }[]; error?: string }> {
  await requireOwner();
  if (!process.env.BUFFER_API_KEY) return { choices: [], error: "Add BUFFER_API_KEY in Vercel to connect TikTok." };
  try { return { choices: await listTikTokChannels() }; } catch (e) { return { choices: [], error: message(e) }; }
}

/** Fields: id, buffer (a value from tiktokChoices). */
export async function connectTikTok(_: Result, f: FormData): Promise<Result> {
  await requireOwner();
  const channel = id(f);
  try {
    const pick = (await listTikTokChannels()).find((c) => c.id === text(f, "buffer"));
    if (!pick) return { error: "Pick a TikTok account." };
    if (pick.disconnected) return { error: "Buffer lost its TikTok login. Reconnect it in Buffer first." };
    const rows = await db()`update poster.channels set active = (external_id is null or active), external_id = ${pick.id}, handle = ${pick.handle}
      where id = ${channel} and platform = 'tiktok' returning id`;
    refresh();
    return rows.length ? { ok: `Connected ${pick.handle}.` } : { error: "Not a TikTok slot." };
  } catch (e) {
    return { error: (e as { code?: string }).code === "23505" ? "That account is already used by another set." : message(e) };
  }
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
