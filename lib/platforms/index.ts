import type { Platform } from "../types";
import { tiktok } from "./buffer";
import { instagram, instagramAuth, threads, threadsAuth } from "./meta";
import type { Adapter, OAuth } from "./types";
import { youtube, youtubeAuth } from "./youtube";

export const adapters: Record<Platform, Adapter> = { tiktok, youtube, instagram, threads };
/** TikTok has no login here: Buffer holds it. */
export const oauths: Partial<Record<Platform, OAuth>> = { youtube: youtubeAuth, instagram: instagramAuth, threads: threadsAuth };
