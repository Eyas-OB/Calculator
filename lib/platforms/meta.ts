// Instagram Reels and Threads use the same two-step flow: make a container, then publish it.
// Docs: developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing
//       developers.facebook.com/docs/threads/posts
import { env } from "../env";
import { bearer, form, Rejected, request, Unclear } from "./http";
import { num, type Adapter, type Job, type Metrics, type OAuth } from "./types";

type Config = {
  name: string;
  api: string;
  createPath: string;
  publishPath: string;
  statusField: "status_code" | "status";
  errorField: "status" | "error_message";
  container: (job: Job, videoUrl: string) => Record<string, string>;
  metricNames: string;
  readMetrics: (m: Record<string, number | null>) => Metrics;
};

const enc = encodeURIComponent;

function adapter(c: Config): Adapter {
  return {
    async prepare(job) {
      const auth = bearer(await job.token());
      const id = job.data.container as string | undefined;
      if (!id) {
        const f = form(c.container(job, await job.fileUrl()));
        const { body } = await request(`${c.name} upload`, `${c.api}/${enc(job.accountId)}/${c.createPath}`, { ...f, headers: { ...f.headers, ...auth }, timeout: 60_000 });
        if (!body?.id) throw new Error(`${c.name} upload: no id returned`);
        return { ready: false, data: { container: body.id } };
      }
      const { body } = await request(`${c.name} processing`, `${c.api}/${enc(id)}?fields=${c.statusField},${c.errorField}`, { headers: auth });
      const status = body?.[c.statusField];
      if (status === "IN_PROGRESS") return { ready: false, data: {} };
      if (status === "PUBLISHED") throw new Unclear(`${c.name} says this video was already published.`);
      if (status !== "FINISHED") throw new Rejected(`${c.name} could not process the video: ${body?.[c.errorField] ?? status}`);
      return {
        ready: true,
        publish: async () => {
          const f = form({ creation_id: id });
          const { body } = await request(`${c.name} publish`, `${c.api}/${enc(job.accountId)}/${c.publishPath}`, { ...f, headers: { ...f.headers, ...auth }, timeout: 60_000 });
          if (!body?.id) throw new Error(`${c.name} publish: no post id returned`);
          return String(body.id);
        },
      };
    },
    async confirm(job) {
      const { body } = await request(`${c.name} check`, `${c.api}/${enc(job.remoteId!)}?fields=id,permalink`, { headers: bearer(await job.token()) });
      return body?.permalink ? { state: "live", url: body.permalink } : { state: "waiting", note: `${c.name} has no public link for it yet.` };
    },
    async metrics(token, _account, ids) {
      const out = new Map<string, Metrics>();
      const headers = bearer(await token());
      for (const id of ids) {
        try {
          const { body } = await request(`${c.name} stats`, `${c.api}/${enc(id)}/insights?metric=${c.metricNames}`, { headers, timeout: 15_000 });
          const m: Record<string, number | null> = {};
          for (const d of body?.data ?? []) m[d.name] = num(d.values?.[0]?.value ?? d.total_value?.value);
          out.set(id, c.readMetrics(m));
        } catch (e) {
          console.warn("stats skipped", (e as Error).message); // e.g. the post was deleted by hand
        }
      }
      return out;
    },
  };
}

const IG = "https://graph.instagram.com";
const TH = "https://graph.threads.com";

export const instagram = adapter({
  name: "Instagram", api: `${IG}/v27.0`, createPath: "media", publishPath: "media_publish",
  statusField: "status_code", errorField: "status",
  container: (job, video_url) => ({ media_type: "REELS", video_url, caption: job.caption, share_to_feed: "true", ...(job.aiGenerated && { is_ai_generated: "true" }) }),
  metricNames: "views,likes,comments,shares",
  readMetrics: (m) => ({ views: m.views ?? null, likes: m.likes ?? null, comments: m.comments ?? null, shares: m.shares ?? null }),
});

export const threads = adapter({
  name: "Threads", api: `${TH}/v1.0`, createPath: "threads", publishPath: "threads_publish",
  statusField: "status", errorField: "error_message",
  container: (job, video_url) => ({ media_type: "VIDEO", video_url, text: job.caption, ...(job.aiGenerated && { is_made_with_ai: "true" }) }),
  metricNames: "views,likes,replies,reposts,quotes,shares",
  // Reposts, quotes and shares are all people passing it on.
  readMetrics: (m) => ({ views: m.views ?? null, likes: m.likes ?? null, comments: m.replies ?? null,
    shares: m.shares == null && m.reposts == null && m.quotes == null ? null : (m.shares ?? 0) + (m.reposts ?? 0) + (m.quotes ?? 0) }),
});

function oauth(o: { name: string; authorize: string; tokenUrl: string; graph: string; me: string; prefix: "ig" | "th"; idVar: string; secretVar: string; scope: string }): OAuth {
  return {
    authorizeUrl: (redirect_uri, state) =>
      `${o.authorize}?` + new URLSearchParams({ client_id: env(o.idVar), redirect_uri, state, response_type: "code", scope: o.scope }),
    async exchange(code, redirect_uri) {
      const { body } = await request(`${o.name} sign-in`, o.tokenUrl,
        form({ client_id: env(o.idVar), client_secret: env(o.secretVar), grant_type: "authorization_code", redirect_uri, code }));
      const short = body?.data?.[0]?.access_token ?? body?.access_token;
      if (!short) throw new Rejected(`${o.name} did not return a login.`);
      const { body: long } = await request(`${o.name} sign-in`, `${o.graph}/access_token?` +
        new URLSearchParams({ grant_type: `${o.prefix}_exchange_token`, client_secret: env(o.secretVar), access_token: short }));
      if (!long?.access_token) throw new Rejected(`${o.name} did not return a long-term login.`);
      const { body: me } = await request(`${o.name} profile`, o.me, { headers: bearer(long.access_token) });
      const id = me?.user_id ?? me?.id;
      if (!id) throw new Rejected(`${o.name} did not say which account this is.`);
      return { tokens: { access: long.access_token, expiresIn: long.expires_in }, account: { id: String(id), handle: me.username ?? String(id) } };
    },
    async refresh({ access }) {
      const { body } = await request(`${o.name} sign-in refresh`, `${o.graph}/refresh_access_token?` +
        new URLSearchParams({ grant_type: `${o.prefix}_refresh_token`, access_token: access }));
      if (!body?.access_token) throw new Error(`${o.name} sign-in refresh: no token returned`);
      return { access: body.access_token, expiresIn: body.expires_in };
    },
  };
}

export const instagramAuth = oauth({
  name: "Instagram", prefix: "ig", authorize: "https://www.instagram.com/oauth/authorize", tokenUrl: "https://api.instagram.com/oauth/access_token",
  graph: IG, me: `${IG}/v27.0/me?fields=user_id,username`, idVar: "INSTAGRAM_APP_ID", secretVar: "INSTAGRAM_APP_SECRET",
  scope: "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights",
});
export const threadsAuth = oauth({
  name: "Threads", prefix: "th", authorize: "https://threads.com/oauth/authorize", tokenUrl: `${TH}/oauth/access_token`,
  graph: TH, me: `${TH}/v1.0/me?fields=id,username`, idVar: "THREADS_APP_ID", secretVar: "THREADS_APP_SECRET",
  scope: "threads_basic,threads_content_publish,threads_manage_insights",
});
