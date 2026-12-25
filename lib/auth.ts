import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sign, unsign } from "./crypto";
import { env } from "./env";

export const SESSION_COOKIE = "poster_session";
const DAYS = 14;

export function validSession(cookie: string | undefined): boolean {
  const s = unsign<{ uid: string }>("session", cookie);
  return !!s && s.uid === env("ALLOWED_USER_ID");
}

export async function startSession(uid: string) {
  (await cookies()).set(SESSION_COOKIE, sign("session", { uid }, DAYS * 86400), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: DAYS * 86400,
  });
}

/** Every page, action and private route calls this itself; proxy.ts is only a first gate. */
export async function requireOwner() {
  if (!validSession((await cookies()).get(SESSION_COOKIE)?.value)) redirect("/login");
}
