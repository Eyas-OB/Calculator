import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { decrypt, encrypt, sign, unsign } from "../lib/crypto";
import { tiktok } from "../lib/platforms/buffer";
import { Rejected } from "../lib/platforms/http";
import { instagram, threads } from "../lib/platforms/meta";
import type { Job } from "../lib/platforms/types";
import { youtube } from "../lib/platforms/youtube";
import { textErrors, videoErrors } from "../lib/types";

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SESSION_SECRET = "test";
process.env.BUFFER_API_KEY = "k";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | "timeout";
function mock(...replies: Reply[]) {
  const calls: { url: string; init: any }[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    const r = replies.shift();
    if (!r) throw new Error("unexpected call");
    if (r === "timeout") throw new DOMException("t", "TimeoutError");
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
  }) as any;
  return calls;
}
const job = (o: Partial<Job> = {}): Job => ({
  postId: "p", caption: "cap", data: {}, remoteId: null, title: "Title", madeForKids: false, aiGenerated: true, mime: "video/mp4", accountId: "acc",
  token: async () => "tok", fileUrl: async () => "https://files/v.mp4", file: async () => new Blob(["abc"]), ...o,
});
async function publisher(p: ReturnType<typeof youtube.prepare>) { const r = await p; assert.ok(r.ready); return r.publish; }
const notRejected = (e: unknown) => !(e instanceof Rejected);

test("youtube sends privacy, kids and AI answers, then uploads once", async () => {
  const calls = mock({ headers: { location: "https://up/1" } }, { status: 201, body: { id: "vid" } });
  assert.equal(await (await publisher(youtube.prepare(job())))(), "vid");
  assert.deepEqual(JSON.parse(calls[0].init.body).status, { privacyStatus: "unlisted", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
  assert.equal(calls.length, 2);
});

test("youtube timeout and 5xx are unclear, 403 is a rejection", async () => {
  mock({ headers: { location: "https://up/1" } }, "timeout");
  await assert.rejects((await publisher(youtube.prepare(job())))(), notRejected);
  mock({ headers: { location: "https://up/1" } }, { status: 503, body: { error: { message: "x" } } });
  await assert.rejects((await publisher(youtube.prepare(job())))(), notRejected);
  mock({ headers: { location: "https://up/1" } }, { status: 403, body: { error: { message: "quota" } } });
  await assert.rejects((await publisher(youtube.prepare(job())))(), Rejected);
});

test("youtube forced to private is flagged", async () => {
  mock({ body: { items: [{ status: { uploadStatus: "processed", privacyStatus: "private" } }] } });
  assert.equal((await youtube.confirm(job({ remoteId: "v" }))).state, "unclear");
});

test("instagram: container, wait, publish", async () => {
  mock({ body: { id: "c" } });
  assert.deepEqual(await instagram.prepare(job()), { ready: false, data: { container: "c" } });
  mock({ body: { status_code: "IN_PROGRESS" } });
  assert.deepEqual(await instagram.prepare(job({ data: { container: "c" } })), { ready: false, data: {} });
  const calls = mock({ body: { status_code: "FINISHED" } }, { body: { id: "m" } });
  assert.equal(await (await publisher(instagram.prepare(job({ data: { container: "c" } }))))(), "m");
  assert.match(calls[1].url, /acc\/media_publish$/);
});

test("meta: a temporary 400 while publishing is unclear, an already published one never repeats", async () => {
  mock({ body: { status: "FINISHED" } }, { status: 400, body: { error: { message: "x", is_transient: true } } });
  await assert.rejects((await publisher(threads.prepare(job({ data: { container: "c" } }))))(), notRejected);
  mock({ body: { status: "PUBLISHED" } });
  await assert.rejects(threads.prepare(job({ data: { container: "c" } })), /already published/);
});

test("buffer posts automatically, right now", async () => {
  const calls = mock({ body: { id: "a", status: "ready" } }, { body: { data: { createPost: { __typename: "PostActionSuccess", post: { id: "b" } } } } });
  assert.equal(await (await publisher(tiktok.prepare(job({ accountId: "org/ch" }))))(), "b");
  const { input } = JSON.parse(calls[1].init.body).variables;
  assert.equal(input.schedulingType, "automatic");
  assert.equal(input.mode, "shareNow");
  assert.equal(input.channelId, "ch");
  assert.equal(input.metadata.tiktok.isAiGenerated, true);
});

test("buffer: known refusals are rejections, anything else is unclear", async () => {
  const up = { body: { id: "a", status: "ready" } };
  mock(up, { body: { data: { createPost: { __typename: "LimitReachedError", message: "x" } } } });
  await assert.rejects((await publisher(tiktok.prepare(job({ accountId: "o/c" }))))(), Rejected);
  mock(up, { body: { data: { createPost: { __typename: "UnexpectedError", message: "x" } } } });
  await assert.rejects((await publisher(tiktok.prepare(job({ accountId: "o/c" }))))(), notRejected);
  mock(up, { body: { errors: [{ message: "x", extensions: { code: "UNEXPECTED" } }] } });
  await assert.rejects((await publisher(tiktok.prepare(job({ accountId: "o/c" }))))(), notRejected);
});

test("tokens are bound to their account; cookies can't be forged, reused or outlive their date", () => {
  const c = encrypt("secret", "a");
  assert.equal(decrypt(c, "a"), "secret");
  assert.throws(() => decrypt(c, "b"));
  const s = sign("session", { uid: "u" }, 60);
  assert.deepEqual(unsign("session", s), { uid: "u" });
  assert.equal(unsign("oauth", s), null);
  assert.equal(unsign("session", s.slice(0, -2) + "xx"), null);
  assert.equal(unsign("session", sign("session", {}, -1)), null);
});

test("file and text checks", () => {
  const ok = { type: "video/mp4", size: 1000, width: 1080, height: 1920, duration: 30 };
  assert.deepEqual(videoErrors(ok), []);
  assert.equal(videoErrors({ ...ok, width: 1920, height: 1080 }).length, 1);
  assert.equal(videoErrors({ ...ok, duration: 61, size: 60e6, type: "video/webm" }).length, 3);
  assert.deepEqual(textErrors("Hi", {}), []);
  assert.equal(textErrors("", { threads: "x".repeat(501) }).length, 2);
});
