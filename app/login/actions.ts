"use server";
import { createClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { startSession } from "@/lib/auth";
import { env } from "@/lib/env";

export async function login(form: FormData) {
  const client = createClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({
    email: String(form.get("email") ?? ""), password: String(form.get("password") ?? ""),
  });
  // Supabase is only used to prove who this is; its own session is dropped right away.
  if (data?.session) await client.auth.signOut({ scope: "local" }).catch(() => {});
  // Other Scroll Notes users get the same answer as a wrong password.
  if (error || data.user?.id !== env("ALLOWED_USER_ID")) redirect("/login?error=1");
  await startSession(data.user.id);
  redirect("/");
}
