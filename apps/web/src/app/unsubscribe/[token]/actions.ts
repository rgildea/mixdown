"use server";

import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/comment-rules";

// The unsubscribe page's button (#262, ADR 0014 point 10). Public: anyone holding the token may use it, and the token is
// the only thing it acts on. Opening the page changes nothing (mail scanners open every link); only this POST does.

export type UnsubscribeState = { done: boolean; error: string | null };

export async function unsubscribe(token: string, _prev: UnsubscribeState): Promise<UnsubscribeState> {
  if (!isUuid(token)) return { done: false, error: "This unsubscribe link no longer works." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("unsubscribe_version_email", { p_token: token });
  if (error) {
    console.error("unsubscribe:", error.code, error.message);
    return { done: false, error: "Couldn't unsubscribe. Try again." };
  }
  // A token that no longer matches (already used, or the address changed) leaves nothing to stop: unsubscribed.
  return { done: true, error: null };
}
