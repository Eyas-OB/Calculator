// TikTok goes through Buffer. Docs: developers.buffer.com
import { env } from "../env";
import { bearer, Rejected, request } from "./http";
import { num, type Adapter, type Metrics } from "./types";

const CLEAR_CODES = ["UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "RATE_LIMIT_EXCEEDED", "BAD_USER_INPUT", "GRAPHQL_VALIDATION_FAILED"];
const CLEAR_TYPES = ["InvalidInputError", "LimitReachedError", "UnauthorizedError", "NotFoundError"];

async function gql(label: string, query: string, variables: object = {}): Promise<any> {
  const { body } = await request(label, "https://api.buffer.com", {
    method: "POST", headers: { ...bearer(env("BUFFER_API_KEY")), "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }),
  });
  const err = body?.errors?.[0];
  if (err) {
    const message = `${label}: ${err.message}`.slice(0, 500);
    if (CLEAR_CODES.includes(err.extensions?.code)) throw new Rejected(message);
    throw new Error(message);
  }
  return body?.data;
}

// A Buffer account is stored as "organizationId/channelId".
const split = (accountId: string) => { const [org, channel] = accountId.split("/"); return { org, channel }; };

export async function listTikTokChannels(): Promise<{ id: string; handle: string; disconnected: boolean }[]> {
  const orgs = (await gql("Buffer account", `{ account { organizations { id } } }`))?.account?.organizations ?? [];
  const out = [];
  for (const o of orgs) {
    const d = await gql("Buffer channels", `query($o: OrganizationId!) { channels(input: { organizationId: $o }) { id name displayName service isDisconnected } }`, { o: o.id });
    for (const c of d?.channels ?? []) if (c.service === "tiktok") out.push({ id: `${o.id}/${c.id}`, handle: c.displayName || c.name, disconnected: !!c.isDisconnected });
  }
  return out;
}

export const tiktok: Adapter = {
  async prepare(job) {
    const { org, channel } = split(job.accountId);
    let id = job.data.asset as string | undefined;
    let status: string | undefined;
    if (!id) {
      const { body } = await request("Buffer upload", "https://uploads.buffer.com/uploads/url", {
        method: "POST", timeout: 75_000,
        headers: { ...bearer(env("BUFFER_API_KEY")), "Content-Type": "application/json", Prefer: "wait=45" },
        body: JSON.stringify({ url: await job.fileUrl(), metadata: { filename: `${job.postId}.${job.mime === "video/quicktime" ? "mov" : "mp4"}`, organizationId: org } }),
      });
      if (!body?.id) throw new Error("Buffer upload: no id returned");
      id = body.id; status = body.status;
    } else {
      const d = await gql("Buffer upload check", `query($o: OrganizationId!, $ids: [AssetId!]!) { assets(input: { organizationId: $o, ids: $ids }) { edges { node { id status } } } }`, { o: org, ids: [id] });
      status = d?.assets?.edges?.[0]?.node?.status;
    }
    if (status === "failed") throw new Rejected("Buffer could not read the video file.");
    if (status !== "ready") return { ready: false, data: { asset: id } };
    return {
      ready: true,
      publish: async () => {
        const d = await gql("Buffer post", `mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`, {
          input: {
            channelId: channel, text: job.caption, schedulingType: "automatic", mode: "shareNow",
            assets: [{ video: { id } }], metadata: { tiktok: { isAiGenerated: job.aiGenerated } },
          },
        });
        const r = d?.createPost;
        if (r?.post?.id) return r.post.id;
        const message = `Buffer: ${r?.message ?? "no answer"}`;
        if (CLEAR_TYPES.includes(r?.__typename)) throw new Rejected(message);
        throw new Error(message);
      },
    };
  },

  async confirm(job) {
    const p = (await gql("Buffer post check", `query($id: PostId!) { post(input: { id: $id }) { status externalLink error { message } } }`, { id: job.remoteId }))?.post;
    if (p?.status === "sent") return { state: "live", url: p.externalLink ?? null };
    if (p?.status === "scheduled" || p?.status === "sending") return { state: "waiting", note: "Buffer is still sending it to TikTok." };
    // TikTok can time out after accepting a video, so an error here is not proof that nothing was posted.
    return { state: "unclear", error: p?.error?.message ? `Buffer: ${p.error.message}` : `Buffer reports the post as "${p?.status ?? "missing"}".` };
  },

  async metrics(_token, accountId, ids) {
    // One request per account per day: Buffer's free plan has a small monthly allowance.
    const { org, channel } = split(accountId);
    const d = await gql("Buffer stats", `query($o: OrganizationId!, $c: ChannelId!) { posts(first: 50, input: { organizationId: $o, filter: { status: [sent], channelIds: [$c] }, sort: [{ field: dueAt, direction: desc }] }) { edges { node { id metricsUpdatedAt metrics { type value } } } } }`, { o: org, c: channel });
    const out = new Map<string, Metrics>();
    for (const { node } of d?.posts?.edges ?? []) {
      if (!ids.includes(node.id) || !node.metricsUpdatedAt) continue;
      const m = Object.fromEntries((node.metrics ?? []).map((x: any) => [x.type, x.value]));
      out.set(node.id, { views: num(m.views), likes: num(m.reactions ?? m.likes), comments: num(m.comments), shares: num(m.shares) });
    }
    return out;
  },
};
