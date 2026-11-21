import "server-only";
import { createClient } from "@/lib/supabase/server";

/** The engineer's profile name (ADR 0011, #70), or "" if they haven't set one. RLS: only their own row. */
export async function getProfileName(userId: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("display_name").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data?.display_name ?? "";
}
