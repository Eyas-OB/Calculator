import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { requireOwner } from "@/lib/auth";
import { sign } from "@/lib/crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { oauths } from "@/lib/platforms";
import { isPlatform } from "@/lib/types";

/** Starts a platform login for one account slot: /api/connect/youtube?channel=<id> */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  await requireOwner();
  const { platform } = await params;
  const channel = new URL(req.url).searchParams.get("channel") ?? "";
  const oauth = isPlatform(platform) ? oauths[platform] : undefined;
  if (!oauth || !/^[0-9a-f-]{36}$/.test(channel)) return new Response("Not found", { status: 404 });
  const [row] = await db()`select 1 from poster.channels where id = ${channel} and platform = ${platform}`;
  if (!row) return new Response("Not found", { status: 404 });

  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("poster_oauth", sign("oauth", { state, channel, platform }, 600), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/connect", maxAge: 600,
  });
  return Response.redirect(oauth.authorizeUrl(`${env("APP_URL")}/api/connect/${platform}/callback`, state));
}
