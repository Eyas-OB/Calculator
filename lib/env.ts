import type { Platform } from "./types";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

/** Platforms allowed to really post. Empty means dry run. */
export function livePlatforms(): Platform[] {
  const wanted = (process.env.LIVE_PLATFORMS ?? "").split(",").map((s) => s.trim().toLowerCase());
  return (["youtube", "tiktok", "instagram", "threads"] as Platform[]).filter((p) => wanted.includes(p));
}

/** Anything other than an exact "public" stays unlisted. */
export function youtubePrivacy(): "public" | "unlisted" {
  return process.env.YOUTUBE_PRIVACY === "public" ? "public" : "unlisted";
}
