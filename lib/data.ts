import "server-only";
import { db } from "./db";
import { livePlatforms } from "./env";
import type { Platform, PostStatus } from "./types";

export type SetRow = { key: string; name: string };
export type Channel = {
  id: string; set_key: string; platform: Platform; handle: string | null; connected: boolean; active: boolean;
  post_time: string; expires_at: Date | null; refresh_error: string | null;
};
export type Draft = {
  id: string; set_key: string; set_name: string; title: string; captions: Partial<Record<Platform, string>>; duration_seconds: number;
  size_bytes: number; storage_path: string; made_for_kids: boolean | null; ai_generated: boolean | null; platforms: Platform[];
};
export type QueuePost = {
  id: string; video_id: string; title: string; set_key: string; set_name: string; platform: Platform; handle: string | null;
  post_date: string; scheduled_for: Date; status: PostStatus; attempts: number; last_error: string | null; remote_url: string | null; dry_run_at: Date | null;
};
export type Runway = { key: string; name: string; days: number; last_day: string | null };
export type StatRow = {
  post_id: string; video_id: string; title: string; set_key: string; set_name: string; platform: Platform; remote_url: string | null;
  published_at: Date; captured_at: Date | null; views: number | null; likes: number | null; comments: number | null; shares: number | null;
};
export type Alert = { level: "bad" | "warn" | "info"; text: string; href?: string };

export const getSets = () => db()<SetRow[]>`select key, name from poster.sets order by created_at, key`;

export const getChannels = () => db()<Channel[]>`
  select c.id, c.set_key, c.platform, c.handle, c.external_id is not null as connected, c.active,
    to_char(c.post_time, 'HH24:MI') as post_time, t.expires_at, t.refresh_error
  from poster.channels c left join poster.account_tokens t on t.channel_id = c.id
  order by c.set_key, array_position(array['tiktok', 'youtube', 'instagram', 'threads'], c.platform)`;

/** Uploaded, not approved yet. `platforms` is where it would go if approved now. */
export const getDrafts = () => db()<Draft[]>`
  select v.id, v.set_key, s.name as set_name, v.title, v.captions, v.duration_seconds::float8 as duration_seconds, v.size_bytes::float8 as size_bytes,
    v.storage_path, v.made_for_kids, v.ai_generated,
    coalesce((select array_agg(c.platform order by c.platform) from poster.channels c where c.set_key = v.set_key and c.active), '{}') as platforms
  from poster.videos v join poster.sets s on s.key = v.set_key where v.approved_at is null order by v.created_at`;

/** The next 5 weeks, the last 7 days, and anything unfinished from before that. */
export const getQueue = () => db()<QueuePost[]>`
  select p.id, p.video_id, v.title, v.set_key, s.name as set_name, c.platform, c.handle, p.post_date::text as post_date, p.scheduled_for,
    p.status, p.attempts, p.last_error, p.remote_url, p.dry_run_at
  from poster.posts p join poster.videos v on v.id = p.video_id join poster.channels c on c.id = p.channel_id join poster.sets s on s.key = v.set_key
  where p.post_date < current_date + 36 and (p.post_date > current_date - 8 or p.status in ('queued', 'publishing', 'failed', 'needs_check'))
  order by p.post_date, v.set_key, p.scheduled_for, c.platform`;

/** Days of videos left, for sets with at least one active account. */
export const getRunway = () => db()<Runway[]>`
  select s.key, s.name, r.days_queued::int as days, r.last_day::text as last_day
  from poster.runway r join poster.sets s on s.key = r.set_key order by s.created_at, s.key`;

/** Every published post with its newest numbers. */
export const getStats = () => db()<StatRow[]>`
  select p.id as post_id, v.id as video_id, v.title, v.set_key, s.name as set_name, c.platform, p.remote_url, p.published_at, m.captured_at,
    m.views::float8 as views, m.likes::float8 as likes, m.comments::float8 as comments, m.shares::float8 as shares
  from poster.posts p join poster.videos v on v.id = p.video_id join poster.sets s on s.key = v.set_key join poster.channels c on c.id = p.channel_id
  left join lateral (select * from poster.post_metrics x where x.post_id = p.id order by x.captured_at desc limit 1) m on true
  where p.status = 'published' order by p.published_at desc`;

/** Shown at the top of every page. */
export async function getAlerts(): Promise<Alert[]> {
  const live = livePlatforms();
  const [[a], runway, channels] = await Promise.all([
    db()`select
      (select count(*)::int from poster.posts where status = 'needs_check') as needs_check,
      (select count(*)::int from poster.posts where status = 'failed') as failed,
      (select count(*)::int from poster.posts p join poster.channels c on c.id = p.channel_id where p.status = 'queued' and c.active
        and c.platform = any (${live}::text[]) and p.scheduled_for < now() - interval '2 hours') as late,
      (select updated_at from poster.app_state where key = 'last_worker_run') as worker,
      (select value -> 'errors' from poster.app_state where key = 'last_daily_run') as daily_errors,
      (select updated_at from poster.app_state where key = 'last_daily_run') as daily,
      poster.storage_bytes()::float8 as bytes`,
    getRunway(), getChannels(),
  ]);
  const out: Alert[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (a.needs_check) out.push({ level: "bad", text: `${n(a.needs_check, "post needs", "posts need")} you to check the account: it may or may not be live.`, href: "/queue#problems" });
  if (a.failed) out.push({ level: "bad", text: `${n(a.failed, "post", "posts")} failed.`, href: "/queue#problems" });
  for (const c of channels.filter((c) => c.refresh_error))
    out.push({ level: "bad", text: `${c.handle ?? c.platform} (${c.platform}) could not renew its login. Reconnect it.`, href: "/accounts" });
  if (a.late) out.push({ level: "warn", text: `${n(a.late, "post is", "posts are")} more than 2 hours late. Late posts go out one per account per day.`, href: "/queue" });
  if (!a.worker || Date.now() - a.worker.getTime() > 20 * 60_000)
    out.push({ level: "bad", text: a.worker ? "The posting timer has stopped. Nothing will post." : "The posting timer has never run. Nothing will post yet." });
  for (const e of (a.daily_errors ?? []) as string[]) out.push({ level: "warn", text: `Daily check: ${e}`, href: "/accounts" });
  if (a.daily && Date.now() - a.daily.getTime() > 26 * 3600_000) out.push({ level: "warn", text: "The daily check has not run today, so stats and logins may be stale." });
  for (const r of runway.filter((r) => r.days < 3)) out.push({ level: "warn", text: `${r.name} has ${n(r.days, "day", "days")} of videos left.`, href: "/" });
  if (a.bytes > 0.8 * 1024 ** 3) out.push({ level: "warn", text: `Storage is ${Math.round((a.bytes / 1024 ** 3) * 100)}% full (shared with Scroll Notes).` });
  if (!live.length) out.push({ level: "info", text: "Dry run: posts are logged, not published." });
  return out;
}
