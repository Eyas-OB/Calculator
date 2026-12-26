import Link from "next/link";
import { getStats, type StatRow } from "@/lib/data";
import { PLATFORM_NAME, type Platform } from "@/lib/types";

const DASH = "\u2013";
const fmt = (n: number | null) => (n === null ? DASH : n.toLocaleString("en-US"));
/** Adds up the numbers the platforms report. Nulls are left out. Only nulls gives a dash. */
const sum = (xs: (number | null)[]) => {
  const known = xs.filter((x): x is number => x !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};
const byViews = (a: { views: number | null }, b: { views: number | null }) => (b.views ?? -1) - (a.views ?? -1);

type Totals = { posts: number; views: number | null; likes: number | null; comments: number | null; shares: number | null };
function totals(rows: StatRow[]): Totals {
  return {
    posts: rows.length,
    views: sum(rows.map((r) => r.views)),
    likes: sum(rows.map((r) => r.likes)),
    comments: sum(rows.map((r) => r.comments)),
    shares: sum(rows.map((r) => r.shares)),
  };
}

function groupBy<K extends string>(rows: StatRow[], key: (r: StatRow) => K): (Totals & { key: K; label: string; rows: StatRow[] })[] {
  const groups = new Map<K, StatRow[]>();
  for (const r of rows) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
  return [...groups.entries()].map(([k, rs]) => ({ key: k, label: "", rows: rs, ...totals(rs) }));
}

const NUMBER_HEADS = ["Posts", "Views", "Likes", "Comments", "Shares"] as const;

function NumberCells({ t }: { t: Totals }) {
  return (
    <>
      <td className="num">{t.posts}</td>
      <td className="num">{fmt(t.views)}</td>
      <td className="num">{fmt(t.likes)}</td>
      <td className="num">{fmt(t.comments)}</td>
      <td className="num">{fmt(t.shares)}</td>
    </>
  );
}

export default async function StatsPage() {
  const rows = await getStats();

  if (rows.length === 0) {
    return (
      <>
        <h1>Stats</h1>
        <section className="card empty stack" aria-label="No stats yet">
          <p>No stats yet. Stats appear once a post is live.</p>
          <p className="muted">Numbers update once a day, so they can take a day to show up.</p>
          <p><Link href="/queue">See the queue</Link></p>
        </section>
      </>
    );
  }

  const all = totals(rows);
  const tiles: { label: string; value: number | null }[] = [
    { label: "Views", value: all.views },
    { label: "Likes", value: all.likes },
    { label: "Comments", value: all.comments },
    { label: "Shares", value: all.shares },
  ];

  const sets = groupBy(rows, (r) => r.set_key).map((g) => ({ ...g, label: rows.find((r) => r.set_key === g.key)?.set_name ?? g.key })).sort(byViews);
  const platforms = groupBy(rows, (r) => r.platform as Platform).map((g) => ({ ...g, label: PLATFORM_NAME[g.key] })).sort(byViews);
  const videos = groupBy(rows, (r) => r.video_id)
    .map((g) => ({ ...g, label: g.rows[0].title, set: g.rows[0].set_name }))
    .sort(byViews);

  return (
    <>
      <h1>Stats</h1>
      <p className="muted">Numbers update once a day. {DASH} means the platform does not report that number, and it is left out of totals.</p>

      <section aria-labelledby="totals-heading" className="section">
        <h2 id="totals-heading" className="sr-only">Totals</h2>
        <div className="tiles">
          {tiles.map((t) => (
            <div key={t.label} className="tile">
              <span className="label">{t.label}</span>
              <span className="value">{fmt(t.value)}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="by-set-heading" className="section">
        <h2 id="by-set-heading">By set</h2>
        <div className="table-wrap" role="region" aria-labelledby="by-set-heading" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Set</th>
                {NUMBER_HEADS.map((h) => <th key={h} scope="col" className="num">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => (
                <tr key={s.key}>
                  <th scope="row">{s.label}</th>
                  <NumberCells t={s} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="by-platform-heading" className="section">
        <h2 id="by-platform-heading">By platform</h2>
        <div className="table-wrap" role="region" aria-labelledby="by-platform-heading" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Platform</th>
                {NUMBER_HEADS.map((h) => <th key={h} scope="col" className="num">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {platforms.map((p) => (
                <tr key={p.key}>
                  <th scope="row">{p.label}</th>
                  <NumberCells t={p} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="by-video-heading" className="section">
        <h2 id="by-video-heading">By video</h2>
        <div className="table-wrap" role="region" aria-labelledby="by-video-heading" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Video</th>
                <th scope="col" className="num">Posts</th>
                <th scope="col" className="num">Views</th>
                <th scope="col" className="num">Likes</th>
                <th scope="col" className="num">Comments</th>
                <th scope="col" className="num">Shares</th>
              </tr>
            </thead>
            <tbody>
              {videos.map((v) => (
                <tr key={v.key}>
                  <td className="wrap">
                    <strong>{v.label}</strong>
                    <span className="sub">{v.set}</span>
                    <span className="links">
                      {v.rows.map((r) =>
                        r.remote_url ? (
                          <a key={r.post_id} href={r.remote_url} rel="noopener noreferrer">
                            {PLATFORM_NAME[r.platform]} post<span className="sr-only"> of {v.label}</span>
                          </a>
                        ) : (
                          <span key={r.post_id} className="muted">{PLATFORM_NAME[r.platform]}</span>
                        ),
                      )}
                    </span>
                  </td>
                  <td className="num">{v.posts}</td>
                  <td className="num">{fmt(v.views)}</td>
                  <td className="num">{fmt(v.likes)}</td>
                  <td className="num">{fmt(v.comments)}</td>
                  <td className="num">{fmt(v.shares)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
