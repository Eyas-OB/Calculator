// Docs: developers.google.com/youtube/data/guides/using_resumable_upload_protocol
//       developers.google.com/identity/protocols/oauth2/web-server
import { env, youtubePrivacy } from "../env";
import { bearer, form, Rejected, request } from "./http";
import { num, type Adapter, type Metrics, type OAuth } from "./types";

const API = "https://www.googleapis.com/youtube/v3";
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];

export const youtube: Adapter = {
  async prepare(job) {
    const token = await job.token();
    const file = await job.file();
    const { res } = await request("YouTube upload start",
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: {
          ...bearer(token), "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(file.size), "X-Upload-Content-Type": job.mime,
        },
        body: JSON.stringify({
          snippet: { title: job.title, description: job.caption },
          status: {
            privacyStatus: youtubePrivacy(),
            selfDeclaredMadeForKids: job.madeForKids,
            containsSyntheticMedia: job.aiGenerated,
          },
        }),
      });
    const session = res.headers.get("location");
    if (!session) throw new Error("YouTube upload start: no upload address returned");
    return {
      ready: true,
      publish: async () => {
        const { body } = await request("YouTube upload", session, {
          method: "PUT", headers: { ...bearer(token), "Content-Type": job.mime }, body: file, timeout: 150_000,
        });
        if (!body?.id) throw new Error("YouTube upload: no video id returned");
        return body.id;
      },
    };
  },

  async confirm(job) {
    const { body } = await request("YouTube check", `${API}/videos?part=status&id=${encodeURIComponent(job.remoteId!)}`, { headers: bearer(await job.token()) });
    const s = body?.items?.[0]?.status;
    if (!s) return { state: "waiting", note: "YouTube does not list the video yet." };
    if (["failed", "rejected", "deleted"].includes(s.uploadStatus))
      return { state: "rejected", error: `YouTube ${s.uploadStatus} the video: ${s.rejectionReason ?? s.failureReason ?? "no reason given"}` };
    if (s.uploadStatus !== "processed") return { state: "waiting", note: "YouTube is still processing the video." };
    if (s.privacyStatus === "private") return { state: "unclear", error: "Uploaded, but YouTube made it private. Check YouTube Studio." };
    return { state: "live", url: `https://www.youtube.com/shorts/${job.remoteId}` };
  },

  async metrics(token, _account, ids) {
    const out = new Map<string, Metrics>();
    for (let i = 0; i < ids.length; i += 50) {
      const { body } = await request("YouTube stats", `${API}/videos?part=statistics&id=${ids.slice(i, i + 50).join(",")}`, { headers: bearer(await token()) });
      for (const v of body?.items ?? [])
        out.set(v.id, { views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount), shares: null });
    }
    return out;
  },
};

const client = () => ({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET") });

export const youtubeAuth: OAuth = {
  authorizeUrl: (redirect_uri, state) =>
    "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"), redirect_uri, state, response_type: "code", scope: SCOPES.join(" "),
      access_type: "offline", prompt: "consent select_account",
    }),
  async exchange(code, redirect_uri) {
    const { body: t } = await request("Google sign-in", "https://oauth2.googleapis.com/token",
      form({ ...client(), code, redirect_uri, grant_type: "authorization_code" }));
    if (!t?.refresh_token) throw new Rejected("Google did not return a long-term login. Try connecting again.");
    if (!SCOPES.every((s) => String(t.scope).split(" ").includes(s)))
      throw new Rejected("Leave both YouTube permissions ticked when you connect.");
    const { body } = await request("YouTube channel", `${API}/channels?part=snippet&mine=true`, { headers: bearer(t.access_token) });
    const ch = body?.items?.[0];
    if (!ch) throw new Rejected("That Google account has no YouTube channel.");
    return {
      tokens: { access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in },
      account: { id: ch.id, handle: ch.snippet?.customUrl ?? ch.snippet?.title ?? ch.id },
    };
  },
  async refresh({ refresh }) {
    if (!refresh) throw new Rejected("No long-term Google login saved. Reconnect the account.");
    const { body: t } = await request("Google sign-in refresh", "https://oauth2.googleapis.com/token",
      form({ ...client(), refresh_token: refresh, grant_type: "refresh_token" }));
    return { access: t.access_token, refresh: t.refresh_token ?? refresh, expiresIn: t.expires_in };
  },
};
