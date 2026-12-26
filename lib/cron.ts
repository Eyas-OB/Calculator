import "server-only";
import { safeEqual } from "./crypto";

/** Runs a job only for callers that know CRON_SECRET. */
export async function cronRoute(req: Request, job: () => Promise<unknown>): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`))
    return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    return Response.json({ ok: true, result: await job() });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
