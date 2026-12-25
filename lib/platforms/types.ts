import type { Platform } from "../types";

export type Job = {
  postId: string;
  caption: string;
  data: Record<string, any>; // what earlier steps saved
  remoteId: string | null;
  title: string;
  madeForKids: boolean;
  aiGenerated: boolean;
  mime: string;
  accountId: string; // the platform's id for the account
  token: () => Promise<string>;
  fileUrl: () => Promise<string>;
  file: () => Promise<Blob>;
};

export type Prepared =
  /** Not ready to publish yet. `data` is saved and prepare() runs again later. */
  | { ready: false; data: Record<string, any> }
  /** publish() is the single call that makes the video public. It returns the platform's id. */
  | { ready: true; publish: () => Promise<string> };

export type Confirmed =
  | { state: "live"; url: string | null }
  | { state: "waiting"; note: string }
  /** The platform took the post but it will not go live. Never retried by itself. */
  | { state: "rejected"; error: string }
  | { state: "unclear"; error: string };

export type Metrics = { views: number | null; likes: number | null; comments: number | null; shares: number | null };
export type Tokens = { access: string; refresh?: string | null; expiresIn: number };
export type Account = { id: string; handle: string };

export interface Adapter {
  /** Must not make anything public, so it is always safe to repeat. */
  prepare(job: Job): Promise<Prepared>;
  /** Read-only. */
  confirm(job: Job): Promise<Confirmed>;
  metrics(token: () => Promise<string>, accountId: string, remoteIds: string[]): Promise<Map<string, Metrics>>;
}

export interface OAuth {
  authorizeUrl(redirectUri: string, state: string): string;
  exchange(code: string, redirectUri: string): Promise<{ tokens: Tokens; account: Account }>;
  refresh(current: { access: string; refresh: string | null }): Promise<Tokens>;
}

export type { Platform };
export const num = (v: unknown): number | null => (v === undefined || v === null || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));
