export const PLATFORMS = ["tiktok", "youtube", "instagram", "threads"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAME: Record<Platform, string> = {
  tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram", threads: "Threads",
};
export const isPlatform = (s: string): s is Platform => (PLATFORMS as readonly string[]).includes(s);

export type PostStatus = "queued" | "publishing" | "published" | "failed" | "needs_check" | "cancelled";
export const MAX_BYTES = 52_428_800;
export const BUCKET = "poster-shorts";

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Checks shared by the browser and the server. */
export function videoErrors(v: { type: string; size: number; width: number; height: number; duration: number }): string[] {
  const e: string[] = [];
  if (!["video/mp4", "video/quicktime"].includes(v.type)) e.push("Must be an MP4 or MOV file.");
  if (v.size > MAX_BYTES) e.push(`Must be 50 MB or less (this is ${(v.size / 1048576).toFixed(1)} MB).`);
  if (!(v.size > 0)) e.push("The file is empty.");
  if (!(v.width > 0 && v.height > v.width)) e.push(`Must be vertical (this is ${v.width}×${v.height}).`);
  if (!(v.duration >= 3 && v.duration <= 60)) e.push(`Must be 3 to 60 seconds long (this is ${v.duration.toFixed(1)}).`);
  return e;
}

export function textErrors(title: string, captions: Partial<Record<Platform, string>>): string[] {
  const e: string[] = [];
  if (!title.trim()) e.push("Add a title.");
  if (title.length > 100) e.push("The title can be at most 100 characters.");
  if (/[<>]/.test(title + (captions.youtube ?? ""))) e.push("YouTube does not allow < or > in the title or description.");
  if (bytes(captions.youtube ?? "") > 5000) e.push("The YouTube description is too long (5,000 max).");
  if ((captions.instagram ?? "").length > 2200) e.push("The Instagram caption is too long (2,200 max).");
  if ((captions.tiktok ?? "").length > 2200) e.push("The TikTok caption is too long (2,200 max).");
  if (bytes(captions.threads ?? "") > 500) e.push("The Threads text is too long (500 max, emoji count extra).");
  return e;
}
