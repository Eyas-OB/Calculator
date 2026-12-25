/** The platform clearly said no, so nothing was posted. */
export class Rejected extends Error {
  constructor(message: string, readonly retry = true) { super(message); }
}
/** Something may have been posted. Never retried automatically. */
export class Unclear extends Error {}

const CLEAR_NO = new Set([400, 401, 403, 413, 415, 422, 429]);

type Opts = RequestInit & { timeout?: number };

function reason(body: any, status: number): string {
  const e = body?.error;
  const msg = e?.error_user_msg ?? e?.message ?? body?.error_message ?? body?.error_description ?? (typeof e === "string" ? e : null);
  return `${msg ?? "No details given"} (HTTP ${status})`.slice(0, 500);
}

/**
 * One request, no automatic retry. Throws Rejected only for a clear refusal;
 * timeouts, dropped connections, 5xx and unreadable replies throw a plain Error,
 * which the worker treats as unclear when the call was the one that publishes.
 */
export async function request(label: string, url: string, { timeout = 30_000, ...init }: Opts = {}): Promise<{ res: Response; body: any }> {
  let res: Response, text: string;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout), redirect: "error", cache: "no-store" });
    text = await res.text();
  } catch (e) {
    throw new Error(`${label}: no answer (${(e as Error).name})`);
  }
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* handled below */ }
  if (!res.ok) {
    const message = `${label}: ${reason(body, res.status)}`;
    // Meta reports its own temporary faults as a 400 with one of these markers.
    const temporary = body?.error?.is_transient === true || [-1, 1, 2].includes(body?.error?.code);
    if (CLEAR_NO.has(res.status) && body && !temporary) throw new Rejected(message);
    throw new Error(message);
  }
  if (text && body === null) throw new Error(`${label}: unreadable answer`);
  return { res, body };
}

export const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
});
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
