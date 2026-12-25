import "server-only";
import { db } from "./db";
import { decrypt, encrypt } from "./crypto";
import { oauths } from "./platforms";
import type { Tokens } from "./platforms/types";
import type { Platform } from "./types";

type Row = { channel_id: string; platform: Platform; access_token_enc: string; refresh_token_enc: string | null; expires_at: Date | null; refreshed_at: Date };

export async function saveTokens(channelId: string, t: Tokens) {
  const expires = new Date(Date.now() + t.expiresIn * 1000);
  const access = encrypt(t.access, `${channelId}:access`);
  const refresh = t.refresh ? encrypt(t.refresh, `${channelId}:refresh`) : null;
  await db()`insert into poster.account_tokens (channel_id, access_token_enc, refresh_token_enc, expires_at)
    values (${channelId}, ${access}, ${refresh}, ${expires})
    on conflict (channel_id) do update set access_token_enc = excluded.access_token_enc, refresh_token_enc = excluded.refresh_token_enc,
      expires_at = excluded.expires_at, refreshed_at = now(), refresh_error = null`;
}

async function load(channelId: string): Promise<Row> {
  const [row] = await db()<Row[]>`select t.*, c.platform from poster.account_tokens t join poster.channels c on c.id = t.channel_id where t.channel_id = ${channelId}`;
  if (!row) throw new Error("This account is not connected.");
  return row;
}

async function refresh(row: Row): Promise<string> {
  try {
    const t = await oauths[row.platform]!.refresh({
      access: decrypt(row.access_token_enc, `${row.channel_id}:access`),
      refresh: row.refresh_token_enc && decrypt(row.refresh_token_enc, `${row.channel_id}:refresh`),
    });
    await saveTokens(row.channel_id, t);
    return t.access;
  } catch (e) {
    await db()`update poster.account_tokens set refresh_error = ${(e as Error).message.slice(0, 500)} where channel_id = ${row.channel_id}`;
    throw e;
  }
}

const left = (row: Row) => (row.expires_at ? row.expires_at.getTime() - Date.now() : Infinity);

export async function accessToken(channelId: string): Promise<string> {
  const row = await load(channelId);
  // Google tokens last an hour. Meta's last 60 days and are renewed by the daily job.
  if (row.platform === "youtube" && left(row) < 10 * 60_000) return refresh(row);
  return decrypt(row.access_token_enc, `${channelId}:access`);
}

/** Daily: proves every login still works, long before it would expire. */
export async function refreshAll(): Promise<string[]> {
  const rows = await db()<Row[]>`select t.*, c.platform from poster.account_tokens t join poster.channels c on c.id = t.channel_id`;
  const errors: string[] = [];
  for (const row of rows) {
    const age = Date.now() - row.refreshed_at.getTime();
    // Meta refuses to renew a token less than a day old; weekly is plenty for 60-day tokens.
    if (row.platform !== "youtube" && age < 7 * 86400_000 && left(row) > 14 * 86400_000) continue;
    await refresh(row).catch((e) => errors.push(`${row.platform}: ${e.message}`));
  }
  return errors;
}
