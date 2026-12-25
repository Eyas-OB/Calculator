import "server-only";
import { db } from "./db";
import { livePlatforms } from "./env";
import { adapters as realAdapters } from "./platforms";
import { Rejected, Unclear } from "./platforms/http";
import type { Adapter, Job } from "./platforms/types";
import { downloadFile, removeFiles, signedUrl } from "./storage";
import { accessToken } from "./tokens";
import type { Platform } from "./types";

type Claimed = {
  id: string; claim_token: string; step: string | null; step_data: Record<string, any>; caption: string; remote_id: string | null;
  channel_id: string; platform: Platform; external_id: string | null;
  title: string; storage_path: string; made_for_kids: boolean; ai_generated: boolean;
};

export type Deps = { live: Platform[]; adapters: Record<Platform, Adapter>; removeFiles: (paths: string[]) => Promise<void>; budgetMs: number };
const defaults = (): Deps => ({ live: livePlatforms(), adapters: realAdapters, removeFiles, budgetMs: 80_000 });

/**
 * One pass over everything that is due. Safe to run twice at once: the database
 * hands each post to one caller, and `advance_post(..., 'submitting')` succeeds
 * at most once per try, immediately before the call that makes a video public.
 */
export async function runWorker(overrides: Partial<Deps> = {}) {
  const deps = { ...defaults(), ...overrides };
  const sql = db();
  const started = Date.now();
  const log: string[] = [];

  await sql`insert into poster.app_state (key) values ('last_worker_run') on conflict (key) do update set updated_at = now()`;

  // Dry run: say what would have been posted, once per post, and change nothing else.
  const dry = await sql<{ id: string; platform: string; set_key: string; title: string }[]>`
    update poster.posts p set dry_run_at = now() from poster.channels c, poster.videos v
    where c.id = p.channel_id and v.id = p.video_id and p.status = 'queued' and p.dry_run_at is null and c.active
      and p.scheduled_for <= now() and not (c.platform = any (${deps.live}::text[]))
    returning p.id, c.platform, c.set_key, v.title`;
  for (const d of dry) log.push(`dry run: would post "${d.title}" to ${d.set_key}/${d.platform}`);

  if (deps.live.length) {
    const seen: string[] = [];
    while (Date.now() - started < deps.budgetMs) {
      const [post] = await sql<Claimed[]>`
        with p as materialized (select * from poster.claim_post(${deps.live}::text[], ${seen}::uuid[]))
        select p.id, p.claim_token, p.step, p.step_data, p.caption, p.remote_id, p.channel_id, c.platform, c.external_id,
               v.title, v.storage_path, v.made_for_kids, v.ai_generated
        from p join poster.channels c on c.id = p.channel_id join poster.videos v on v.id = p.video_id`;
      if (!post) break;
      seen.push(post.id);
      try {
        log.push(`${post.platform} "${post.title}": ${await handle(post, deps.adapters[post.platform])}`);
      } catch (e) {
        // Only our own bookkeeping can fail here. The claim runs out and claim_post sorts the post safely.
        log.push(`${post.platform} "${post.title}": stopped, ${(e as Error).message}`);
      }
    }
  }

  // Delete files only for videos whose every post is confirmed (or cancelled by hand).
  const done = await sql<{ id: string; storage_path: string }[]>`select id, storage_path from poster.videos_ready_to_delete limit 50`;
  for (const v of done) {
    try {
      await deps.removeFiles([v.storage_path]);
      await sql`update poster.videos set file_deleted_at = now() where id = ${v.id}`;
      log.push(`deleted ${v.storage_path}`);
    } catch (e) {
      log.push(`cleanup: ${(e as Error).message}`);
    }
  }
  for (const line of log) console.log(`[worker] ${line}`);
  return log;
}

async function handle(post: Claimed, adapter: Adapter): Promise<string> {
  const sql = db();
  const { id, claim_token: token } = post;
  const fail = async (e: Error, definite: boolean, retry = true) => {
    const [r] = await sql`select poster.mark_failed(${id}, ${token}, ${e.message}, ${definite}, ${retry}) as status`;
    return `${r.status}: ${e.message}`;
  };
  const release = (wait: string, note: string | null) =>
    sql`select poster.release_post(${id}, ${token}, ${wait}::interval, ${note})`;

  const job: Job = {
    postId: id, caption: post.caption, data: post.step_data, remoteId: post.remote_id, title: post.title,
    madeForKids: post.made_for_kids, aiGenerated: post.ai_generated,
    mime: post.storage_path.endsWith(".mov") ? "video/quicktime" : "video/mp4",
    accountId: post.external_id ?? "",
    token: () => accessToken(post.channel_id),
    fileUrl: () => signedUrl(post.storage_path, 2 * 3600),
    file: () => downloadFile(post.storage_path),
  };

  if (post.step !== "submitted") {
    // Nothing here can make the video public, so any error is safe to retry.
    let prepared;
    try {
      if (!post.external_id) throw new Rejected("This account is not connected.");
      prepared = await adapter.prepare(job);
    } catch (e) {
      return fail(e as Error, !(e instanceof Unclear));
    }
    if (!prepared.ready) {
      await sql`select poster.advance_post(${id}, ${token}, 'prepared', ${sql.json(prepared.data)})`;
      await release("1 minute", null);
      return "uploaded, waiting for the platform to process it";
    }

    // Point of no return. If this line fails, we never publish.
    await sql`select poster.advance_post(${id}, ${token}, 'submitting')`;
    try {
      job.remoteId = await prepared.publish();
    } catch (e) {
      return e instanceof Rejected ? fail(e, true, e.retry) : fail(e as Error, false);
    }
    console.log(`[worker] ${post.platform} accepted post ${id} as ${job.remoteId}`);
    await sql`select poster.advance_post(${id}, ${token}, 'submitted', '{}', ${job.remoteId})`;
  }

  let result;
  try {
    result = await adapter.confirm(job);
  } catch (e) {
    await release("4 minutes", (e as Error).message); // read-only, so look again next time
    return `could not check yet: ${(e as Error).message}`;
  }
  switch (result.state) {
    case "live":
      await sql`select poster.mark_published(${id}, ${token}, ${job.remoteId}, ${result.url})`;
      return "published";
    case "waiting":
      await release("1 minute", null);
      return result.note;
    case "rejected":
      return fail(new Error(result.error), true, false);
    case "unclear":
      return fail(new Error(result.error), false);
  }
}
