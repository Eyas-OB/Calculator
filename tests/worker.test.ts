// Needs the throwaway database: PGHOST=/tmp PGPORT=5544 PGUSER=postgres supabase/tests/run.sh
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import postgres from "postgres";

const host = process.env.PGHOST ?? "/tmp", port = Number(process.env.PGPORT ?? 5544);
process.env.DATABASE_URL = `postgres://poster_app@localhost:${port}/poster_test?host=${encodeURIComponent(host)}`;
const admin = postgres({ host, port, user: "postgres", database: "poster_test", onnotice: () => {} });

const { db } = await import("../lib/db");
const { runWorker } = await import("../lib/worker");
const { Rejected } = await import("../lib/platforms/http");
type Adapter = import("../lib/platforms/types").Adapter;

let publishes: string[] = [];
let removed: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fake(over: Partial<Adapter> & { publish?: () => Promise<string> } = {}): Adapter {
  return {
    prepare: async (job) => ({ ready: true, publish: async () => { publishes.push(job.postId); await sleep(30); return over.publish ? over.publish() : `r-${job.postId}`; } }),
    confirm: async () => ({ state: "live", url: "https://example.com/v" }),
    metrics: async () => new Map(),
    ...over,
  };
}
const run = (a: Adapter, live: any = ["tiktok", "youtube", "instagram", "threads"]) =>
  runWorker({ live, adapters: { tiktok: a, youtube: a, instagram: a, threads: a }, removeFiles: async (p) => { removed.push(...p); } });
const posts = () => admin`select p.*, c.platform from poster.posts p join poster.channels c on c.id = p.channel_id order by post_date, platform`;
const statuses = async () => (await posts()).map((p) => p.status);

async function video(platforms: string[]) {
  await admin`update poster.channels set active = platform = any (${platforms}), external_id = set_key || platform where set_key = 'ball_vs_ball'`;
  const [v] = await admin`insert into poster.videos (set_key, storage_path, sha256, title, duration_seconds, width, height, size_bytes, made_for_kids, ai_generated)
    values ('ball_vs_ball', ${randomUUID() + ".mp4"}, ${randomBytes(32).toString("hex")}, 'T', 20, 1080, 1920, 1000, false, false) returning id`;
  await db()`select poster.approve_video(${v.id})`;
  return v.id;
}
const makeDue = () => admin`update poster.posts set scheduled_for = now() - interval '1 minute'`;

beforeEach(async () => { publishes = []; removed = []; await admin`truncate poster.posts, poster.videos cascade`; });
after(async () => { await db().end(); await admin.end(); });

test("nothing posts before approval or before its time", async () => {
  await video(["youtube"]);
  await run(fake());
  assert.deepEqual(publishes, []);
});

test("one video goes to all four, then the file is deleted once", async () => {
  await video(["tiktok", "youtube", "instagram", "threads"]);
  await makeDue();
  await run(fake());
  assert.deepEqual(await statuses(), Array(4).fill("published"));
  assert.equal(removed.length, 1);
  await run(fake());
  assert.equal(publishes.length, 4);
  assert.equal(removed.length, 1);
});

test("many workers at once never publish a post twice", async () => {
  for (let i = 0; i < 5; i++) {
    await admin`truncate poster.posts, poster.videos cascade`;
    await video(["tiktok", "youtube", "instagram", "threads"]);
    await makeDue();
    await Promise.all(Array.from({ length: 6 }, () => run(fake())));
  }
  assert.equal(publishes.length, 20);
  assert.equal(new Set(publishes).size, 20);
});

test("an unclear result stops at needs_check and keeps the file", async () => {
  await video(["youtube", "threads"]);
  await makeDue();
  await run(fake({ publish: async () => { throw new Error("timeout"); } }));
  assert.deepEqual(await statuses(), ["needs_check", "needs_check"]);
  await admin`update poster.posts set next_attempt_at = null`;
  await run(fake());
  assert.equal(publishes.length, 2);
  assert.equal(removed.length, 0);
});

test("a clear rejection is tried 3 times, then fails", async () => {
  await video(["youtube"]);
  await makeDue();
  for (let i = 0; i < 6; i++) {
    await run(fake({ publish: async () => { throw new Rejected("no"); } }));
    await admin`update poster.posts set next_attempt_at = now() where next_attempt_at is not null`;
  }
  assert.equal(publishes.length, 3);
  assert.deepEqual(await statuses(), ["failed"]);
});

test("a worker killed mid-publish is never repeated", async () => {
  await video(["youtube"]);
  await makeDue();
  const [p] = await db()`select * from poster.claim_post(array['youtube'])`;
  await db()`select poster.advance_post(${p.id}, ${p.claim_token}, 'submitting')`;
  await run(fake());
  assert.deepEqual(await statuses(), ["publishing"]);
  await admin`update poster.posts set locked_until = now() - interval '1 second'`;
  await run(fake());
  assert.deepEqual(await statuses(), ["needs_check"]);
  assert.equal(publishes.length, 0);
  await assert.rejects(db()`select poster.advance_post(${p.id}, ${p.claim_token}, 'submitted')`.execute(), /lost claim/);
});

test("a worker killed before publishing is retried", async () => {
  await video(["youtube"]);
  await makeDue();
  await db()`select * from poster.claim_post(array['youtube'])`;
  await admin`update poster.posts set locked_until = now() - interval '1 second'`;
  await run(fake());
  await admin`update poster.posts set next_attempt_at = now()`;
  await run(fake());
  assert.deepEqual(await statuses(), ["published"]);
  assert.equal(publishes.length, 1);
});

test("waits for processing, and only marks published when live", async () => {
  await video(["instagram"]);
  await makeDue();
  let live = false;
  const a = fake({
    prepare: async (job) => job.data.container ? { ready: true, publish: async () => { publishes.push(job.postId); return "m1"; } } : { ready: false, data: { container: "c1" } },
    confirm: async () => (live ? { state: "live", url: null } : { state: "waiting", note: "wait" }),
  });
  const again = () => admin`update poster.posts set next_attempt_at = null`;
  await run(a); await again();
  assert.equal(publishes.length, 0);
  await run(a); await again();
  assert.deepEqual(await statuses(), ["publishing"]);
  await run(a); await again();
  assert.equal(publishes.length, 1);
  assert.equal(removed.length, 0);
  live = true;
  await run(a);
  assert.deepEqual(await statuses(), ["published"]);
  assert.equal(publishes.length, 1);
});

test("a backlog goes out one a day, not all at once", async () => {
  await video(["youtube"]); await video(["youtube"]); await video(["youtube"]);
  await makeDue();
  await run(fake()); await run(fake());
  assert.equal(publishes.length, 1);
  await admin`update poster.posts set published_at = now() - interval '1 day' where status = 'published'`;
  await run(fake());
  assert.equal(publishes.length, 2);
});

test("dry run changes nothing and logs each post once", async () => {
  await video(["youtube"]);
  await makeDue();
  assert.equal((await run(fake(), [])).length, 1);
  assert.equal((await run(fake(), [])).length, 0);
  assert.deepEqual(await statuses(), ["queued"]);
  assert.equal(publishes.length, 0);
});

test("a paused account does not post", async () => {
  await video(["youtube"]);
  await makeDue();
  await admin`update poster.channels set active = false`;
  await run(fake());
  assert.equal(publishes.length, 0);
});

test("the app's database login cannot see anything outside its schema", async () => {
  await admin`create table if not exists public.secrets (x int)`;
  await assert.rejects(db()`select * from public.secrets`.execute(), /permission denied/);
  await assert.rejects(db()`select * from storage.objects`.execute(), /permission denied/);
  await assert.rejects(db()`select poster.call_app('/x')`.execute(), /permission denied/);
});
