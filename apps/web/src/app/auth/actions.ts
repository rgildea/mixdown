"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/**
 * Deletes the signed-in client's account (#434, ADR 0034 point 24). The database refuses anyone else. It leaves the
 * session cookie to the browser: clearing it here would re-render the page before the client reads that it worked.
 */
export async function deleteClientAccount(): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_client_account");
  if (!error) return { ok: true };
  console.error("delete_client_account:", error.code, error.message);
  return { ok: false, error: "Couldn't delete the account. Try again." };
}
