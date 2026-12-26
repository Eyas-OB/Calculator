import Link from "next/link";
import { getQueue, getRunway, type QueuePost } from "@/lib/data";
import { PLATFORM_NAME, type PostStatus } from "@/lib/types";
import { PostCancel, ProblemActions } from "./post-actions";

const TZ = "America/Chicago";
const STATUS_WORD: Record<PostStatus, string> = {
  queued: "Scheduled", publishing: "Posting", published: "Live", failed: "Failed", needs_check: "Check", cancelled: "Cancelled",
};

/** Dates are plain YYYY-MM-DD strings in Chicago time, so do the arithmetic in UTC. */
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
const dayShort = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });

type VideoGroup = { video_id: string; title: string; set_name: string; posts: QueuePost[] };
function groupByVideo(posts: QueuePost[]): VideoGroup[] {
  const groups = new Map<string, VideoGroup>();
  for (const p of posts) {
    const g = groups.get(p.video_id) ?? { video_id: p.video_id, title: p.title, set_name: p.set_name, posts: [] };
    g.posts.push(p);
    groups.set(p.video_id, g);
  }
  return [...groups.values()];
}

export default async function QueuePage() {
  const [runway, queue] = await Promise.all([getRunway(), getQueue()]);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });

  // Weeks start on Sunday. The grid runs at least two weeks, and on to the last scheduled day.
  const start = addDays(today, -weekday(today));
  const lastScheduled = queue.reduce((max, p) => (p.post_date > max ? p.post_date : max), start);
  const end = lastScheduled > addDays(start, 13) ? lastScheduled : addDays(start, 13);
  const days: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);

  const byDay = new Map<string, QueuePost[]>();
  for (const p of queue) byDay.set(p.post_date, [...(byDay.get(p.post_date) ?? []), p]);
  const problems = queue.filter((p) => p.status === "failed" || p.status === "needs_check");

  return (
    <>
      <h1>Queue</h1>

      <section className="card stack" aria-labelledby="runway-heading">
        <h2 id="runway-heading">Videos left</h2>
        {runway.length === 0 ? (
          <p className="muted">No set has an active account yet. <Link href="/accounts">Open accounts</Link></p>
        ) : (
          <ul className="runway">
            {runway.map((r) => (
              <li key={r.key}>
                <span>{r.name}</span>
                <span>
                  <strong>{r.days} {r.days === 1 ? "day" : "days"}</strong>
                  {r.last_day && <span className="muted"> · last day {dayShort(r.last_day)}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {problems.length > 0 && (
        <section id="problems" aria-labelledby="problems-heading">
          <h2 id="problems-heading">Needs your attention</h2>
          <ul className="problems">
            {problems.map((p) => (
              <li key={p.id} className="card problem">
                <div className="problem-head">
                  <strong>{p.title}</strong>
                  <span className="muted">{PLATFORM_NAME[p.platform]} · {p.set_name}</span>
                </div>
                <p><span className={`chip ${p.status}`}>{PLATFORM_NAME[p.platform]}: {STATUS_WORD[p.status]}</span></p>
                {p.last_error && <p className="problem-error">{p.last_error}</p>}
                <ProblemActions postId={p.id} status={p.status} label={`${PLATFORM_NAME[p.platform]} post of ${p.title}`} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="calendar-heading">
        <h2 id="calendar-heading">Calendar</h2>
        <p className="muted">Times are Chicago time. Each post goes out at its account&apos;s post time.</p>
        <ol className="calendar">
          {days.map((day) => {
            const posts = byDay.get(day) ?? [];
            const videos = groupByVideo(posts);
            const isToday = day === today;
            return (
              <li key={day} className="day" aria-current={isToday ? "date" : undefined}>
                <h3>{dayLabel(day)}{isToday && <span className="muted"> (today)</span>}</h3>
                {videos.length === 0 && <p className="muted day-count">Nothing scheduled</p>}
                {videos.map((v) => (
                  <div key={v.video_id} className="day-video">
                    <h4>{v.title} <span className="muted">({v.set_name})</span></h4>
                    <ul className="post-list">
                      {v.posts.map((p) => (
                        <li key={p.id} className="post-line">
                          <span className={`chip ${p.status}`}>{PLATFORM_NAME[p.platform]}: {STATUS_WORD[p.status]}</span>
                          <span className="time">{clock(p.scheduled_for)}</span>
                          {p.status === "published" && p.remote_url && (
                            <a href={p.remote_url} rel="noopener noreferrer">Open on {PLATFORM_NAME[p.platform]}</a>
                          )}
                          {p.status === "queued" && p.dry_run_at && <span className="muted">logged (dry run)</span>}
                          {p.status === "queued" && (
                            <PostCancel postId={p.id} label={`${PLATFORM_NAME[p.platform]} post of ${p.title}`} />
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </li>
            );
          })}
        </ol>
        {queue.length === 0 && <p className="muted">Nothing is scheduled. <Link href="/approve">Approve a video</Link> to fill the calendar.</p>}
      </section>
    </>
  );
}
