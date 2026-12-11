"use server";

import { createClient } from "@/lib/supabase/server";
import { SHARE_TOKEN } from "@/lib/share-token";
import { minutesUntil, PASSWORD_MAX } from "@/lib/link-rules";

export type RedeemResult =
  | { projectId: string }
  | { error: string }
  /** The link has a password (#428): none typed, or the wrong one. */
  | { refused: "password" }
  /** Too many wrong passwords on this link (ADR 0028 point 12): whole minutes until the next try counts. */
  | { refused: "wait"; minutes: number };

// Redeem a share link for the CURRENT session (ADR 0005). The anonymous sign-in happens in the
// browser beforehand (open-button.tsx), so Supabase's per-IP anonymous limit counts each visitor's
// own IP. This action never creates users, so it can't be used to burn that limit or create junk users.
// The password (#428) goes to the database with the same click and is dropped: never logged, never in a URL.
export async function redeemSharedVersion(token: string, password?: unknown): Promise<RedeemResult> {
  if (typeof token !== "string" || !SHARE_TOKEN.test(token)) return { error: "This link isn't valid." };
  // Untrusted input: only a string of a plausible length goes on; the database decides whether it is right.
  const typed = typeof password === "string" && password.length <= PASSWORD_MAX * 4 ? password : "";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Couldn't start your listening session. Try again." };

  // Returns {project_id} or {refused} since #428 (ADR 0028 point 11); null for a dead link.
  const { data, error } = await supabase.rpc("redeem_share_link", { link_token: token, link_password: typed || undefined });
  if (error) {
    console.error("redeem_share_link:", error.code, error.message);
    return { error: "Couldn't open the mix. Try again." };
  }
  const r = (data ?? null) as { project_id?: string; refused?: string; retry_after?: string } | null;
  if (r?.refused === "wait") return { refused: "wait", minutes: minutesUntil(r.retry_after ?? "", new Date()) };
  if (r?.refused === "password") return { refused: "password" };
  if (!r?.project_id) return { error: "This link is no longer active. Ask for a new one." };
  // Returned (not redirect()ed) so the client navigates itself: a redirect thrown inside the action
  // can surface on the client as a rejected call and flash a bogus "couldn't reach the server".
  return { projectId: String(r.project_id) };
}
