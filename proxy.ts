import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, validSession } from "./lib/auth";

export function proxy(req: NextRequest) {
  if (validSession(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", req.url));
}

// The worker and daily routes check their own secret instead.
export const config = { matcher: ["/((?!login|api/worker|api/daily|_next/static|_next/image|favicon.ico).*)"] };
