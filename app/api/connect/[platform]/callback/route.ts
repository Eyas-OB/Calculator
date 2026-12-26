import { cookies } from "next/headers";
import { requireOwner } from "@/lib/auth";
import { safeEqual, unsign } from "@/lib/crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { oauths } from "@/lib/platforms";
import { saveTokens } from "@/lib/tokens";
import { isPlatform } from "@/lib/types";

export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  await requireOwner();
  const { platform } = await params;
  const q = new URL(req.url).searchParams;
  const back = (key: "error" | "ok", message: string) =>
    Response.redirect(`${env("APP_URL")}/accounts?${new URLSearchParams({ [key]: message })}`);

  const jar = await cookies();
  const saved = unsign<{ state: string; channel: string; platform: string }>("oauth", jar.get("poster_oauth")?.value);
  jar.delete({ name: "poster_oauth", path: "/api/connect" });
  const oauth = isPlatform(platform) ? oauths[platform] : undefined;
  if (!oauth || !saved || saved.platform !== platform || !safeEqual(saved.state, q.get("state") ?? ""))
    return back("error", "That login link expired. Try connecting again.");
  const code = q.get("code");
  if (!code) return back("error", "The login was cancelled.");

  try {
    const { tokens, account } = await oauth.exchange(code, `${env("APP_URL")}/api/connect/${platform}/callback`);
    const sql = db();
    const [taken] = await sql`select 1 from poster.channels where platform = ${platform} and external_id = ${account.id} and id <> ${saved.channel}`;
    if (taken) return back("error", `${account.handle} is already used by another set.`);
    // Save the login before switching the account on.
    await saveTokens(saved.channel, tokens);
    await sql`update poster.channels set active = (external_id is null or active), external_id = ${account.id}, handle = ${account.handle} where id = ${saved.channel}`;
    return back("ok", `Connected ${account.handle}.`);
  } catch (e) {
    console.error("connect failed", (e as Error).message);
    return back("error", (e as Error).message);
  }
}
