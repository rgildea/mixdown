import "server-only";
import { createClient } from "@/lib/supabase/server";

/** The engineer's profile name (ADR 0011, #70), or "" if they haven't set one. RLS: only their own row. */
export async function getProfileName(userId: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("display_name").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data?.display_name ?? "";
}

/**
 * Saves the caller's display name: renames their row, or creates it (only display_name is writable; user_id always
 * defaults to the caller, so no upsert). Used by Profile and by the first sign-in step (#734). Returns the error, if any.
 */
export async function saveDisplayName(userId: string, name: string) {
  const supabase = await createClient();
  const updated = await supabase.from("profiles").update({ display_name: name }).eq("user_id", userId).select("user_id");
  if (updated.error || updated.data.length > 0) return updated.error;
  return (await supabase.from("profiles").insert({ display_name: name })).error;
}

/**
 * Saves the studio name clients see (#80). RLS and a column grant let only the studio's owner change it; a refused
 * update returns no rows rather than an error, so that counts as a failure too. Returns whether it saved.
 */
export async function saveStudioName(workspaceId: string, name: string | null): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("workspaces").update({ name }).eq("id", workspaceId).select("id");
  if (error) console.error("saveStudioName:", error.code, error.message);
  return !error && data.length > 0;
}
