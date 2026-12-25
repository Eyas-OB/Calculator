import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "./env";
import { BUCKET } from "./types";

// The secret key can reach the whole project, so it is only ever used here,
// and only for this one bucket.
const bucket = () =>
  createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage.from(BUCKET);

export async function signedUpload(path: string): Promise<string> {
  const { data, error } = await bucket().createSignedUploadUrl(path);
  if (error) throw new Error(`Could not start the upload: ${error.message}`);
  return data.signedUrl;
}

export async function signedUrl(path: string, seconds: number): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(path, seconds);
  if (error) throw new Error(`Could not open the video file: ${error.message}`);
  return data.signedUrl;
}

export async function fileInfo(path: string): Promise<{ size: number; type: string } | null> {
  const { data, error } = await bucket().info(path);
  return error ? null : { size: data.size ?? 0, type: data.contentType ?? "" };
}

export async function downloadFile(path: string): Promise<Blob> {
  const { data, error } = await bucket().download(path);
  if (error) throw new Error(`Could not read the video file: ${error.message}`);
  return data;
}

export async function removeFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await bucket().remove(paths);
  if (error) throw new Error(`Could not delete the file: ${error.message}`);
}
