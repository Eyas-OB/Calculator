import "server-only";
import { db } from "./db";
import { adapters } from "./platforms";
import { removeFiles } from "./storage";
import { accessToken, refreshAll } from "./tokens";
import { isPlatform } from "./types";

/** Once a day: renew logins, collect stats, remove abandoned uploads. */
export async function runDaily() {
  const sql = db();
  const errors = await refreshAll();

  const accounts = await sql<{ id: string; platform: string; external_id: string; posts: { id: string; remote_id: string }[] }[]>`
    select c.id, c.platform, c.external_id, json_agg(json_build_object('id', p.id, 'remote_id', p.remote_id) order by p.published_at desc) as posts
    from poster.channels c join poster.posts p on p.channel_id = c.id
    where p.status = 'published' and p.remote_id is not null and c.external_id is not null and p.published_at > now() - interval '30 days'
    group by c.id`;
  let saved = 0;
  // Accounts are independent, so one slow or broken login doesn't hold up the rest.
  await Promise.all(accounts.map(async (a) => {
    if (!isPlatform(a.platform)) return;
    try {
      const found = await adapters[a.platform].metrics(() => accessToken(a.id), a.external_id, a.posts.map((p) => p.remote_id));
      for (const p of a.posts) {
        const m = found.get(p.remote_id);
        if (!m) continue;
        await sql`insert into poster.post_metrics (post_id, views, likes, comments, shares) values (${p.id}, ${m.views}, ${m.likes}, ${m.comments}, ${m.shares})`;
        saved++;
      }
    } catch (e) {
      errors.push(`${a.platform} stats: ${(e as Error).message}`);
    }
  }));

  try {
    await removeFiles((await sql<{ name: string }[]>`select poster.orphan_files() as name`).map((r) => r.name));
  } catch (e) {
    errors.push((e as Error).message);
  }
  await sql`insert into poster.app_state (key, value) values ('last_daily_run', ${sql.json({ errors })})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  console.log(`[daily] saved ${saved} stats`, errors);
  return { saved, errors };
}
