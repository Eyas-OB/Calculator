import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";

function key(): Buffer {
  const k = Buffer.from(env("TOKEN_ENCRYPTION_KEY"), "base64");
  if (k.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes in base64");
  return k;
}

/** AES-256-GCM. `context` ties the ciphertext to one account, so rows can't be swapped. */
export function encrypt(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function decrypt(data: string, context: string): string {
  const b = Buffer.from(data, "base64");
  const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

const hmac = (s: string) => createHmac("sha256", env("SESSION_SECRET")).update(s).digest("base64url");

/** Constant-time comparison for strings of any length. */
export function safeEqual(a: string, b: string): boolean {
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

/** Signed, expiring value for cookies. `kind` stops one cookie being used as another. */
export function sign(kind: string, value: object, seconds: number): string {
  const body = Buffer.from(JSON.stringify({ v: value, exp: Date.now() + seconds * 1000 })).toString("base64url");
  return `${body}.${hmac(`${kind}.${body}`)}`;
}

export function unsign<T>(kind: string, signed: string | undefined): T | null {
  const [body, mac] = (signed ?? "").split(".");
  if (!body || !mac || !safeEqual(mac, hmac(`${kind}.${body}`))) return null;
  const { v, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
  return exp > Date.now() ? (v as T) : null;
}
