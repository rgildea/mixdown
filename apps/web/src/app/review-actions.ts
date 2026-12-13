"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isUuid, reviewerName } from "@/lib/comment-rules";
import { trackIds, parseReview, parseRecordedReview, STALE_VERSION } from "@/lib/review-rules";
import { checkVersionEmail, VERSION_EMAIL_CAP_CODE, VERSION_EMAIL_FULL, VERSION_EMAIL_INVALID } from "@/lib/version-email-rules";

// Submitting a review, recording one for a client, withdrawing an approval (ADR 0020) and a client's new-version email
// (#262, #413), as Server Actions that save and call refresh() (ADR 0022, #396): the response carries the re-rendered
// page, so every status on it comes from the database. The playing <audio> keeps playing through it (#393).
//
// Server Actions are public endpoints and their arguments are untrusted (anyone can call them). Each one checks the
// session and validates its input with the same `*-rules.ts` checks; the definer functions (submit_review,
// record_review_for_client, withdraw_approval, set_version_email) decide who may, and these only turn their refusals
// into messages. Next checks the Origin.

/** Saved, or why nothing changed. */
export type ReviewResult =
  | { ok: true }
  | { ok: false; error: string; staleTrackId?: string; /** Tracks whose Request changes has no reason (#292). */ unexplained?: string[] };

const INVALID: ReviewResult = { ok: false, error: "Invalid request." };
/** The link's switch turned off while the page was open (#639): the client can still listen, so say that, not "ended". */
const SWITCH_OFF = "Comments and reviews are off for this link";
const refusal = (message: string, otherwise: string) => (message === SWITCH_OFF ? `${SWITCH_OFF}.` : otherwise);

/**
 * A guest submits a review of a project (#93): `{ verdicts, note, name }`. submit_review allows a guest with a live
 * grant on the project, never a studio member.
 */
export async function submitReview(projectId: unknown, input: unknown): Promise<ReviewResult> {
  if (typeof projectId !== "string" || !isUuid(projectId)) return INVALID;
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Your session ended. Open the share link again." };
  const parsed = parseReview(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { verdicts, note } = parsed.value;
  // A client's first name is theirs for good (#634): their review goes out under the name on their comments.
  const savedName = user.user_metadata?.display_name;
  const name = user.is_anonymous ? reviewerName(savedName, parsed.value.name) : parsed.value.name;

  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_review", {
    p_project_id: projectId,
    p_verdicts: verdicts.map((v) => ({ track_id: v.trackId, version_id: v.versionId, verdict: v.verdict })),
    p_note: note ?? "",
    p_display_name: name,
  });
  if (error) {
    if (error.code === STALE_VERSION) {
      return { ok: false, error: "A track has a new mix since you opened the page, so nothing was sent.", staleTrackId: error.details ?? undefined };
    }
    if (error.code === "42501") return { ok: false, error: refusal(error.message, "You can't review this project any more. Ask the engineer for a new link.") };
    if (error.code === "22023") return { ok: false, error: `${error.message}.`, unexplained: trackIds(error.details) };
    console.error("submitReview:", error.code, error.message);
    return { ok: false, error: "Couldn't send your review. Try again." };
  }

  // Remember the name for comments and the next review. Best effort: the review is saved.
  if (user.is_anonymous && savedName !== name) {
    const { error: nameError } = await supabase.auth.updateUser({ data: { display_name: name } });
    if (nameError) console.error("submitReview: saving display name:", nameError.message);
  }
  refresh();
  return { ok: true };
}

/**
 * A studio member records a review their client gave outside Mixdown (#178): `{ verdicts, note, clientName,
 * arrivedVia }`. record_review_for_client allows only members of the project's studio and stores the caller as
 * recorded_by.
 */
export async function recordReview(projectId: unknown, input: unknown): Promise<ReviewResult> {
  if (typeof projectId !== "string" || !isUuid(projectId)) return INVALID;
  const user = await getSessionUser();
  if (!user || user.is_anonymous) return { ok: false, error: "Sign in to record a review." };
  const parsed = parseRecordedReview(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { verdicts, note, name, arrivedVia } = parsed.value;

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_review_for_client", {
    p_project_id: projectId,
    p_verdicts: verdicts.map((v) => ({ track_id: v.trackId, version_id: v.versionId, verdict: v.verdict })),
    p_note: note ?? "",
    p_client_name: name,
    p_arrived_via: arrivedVia ?? "",
  });
  if (error) {
    if (error.code === STALE_VERSION) {
      return { ok: false, error: "A track has a new mix since you opened the page, so nothing was recorded.", staleTrackId: error.details ?? undefined };
    }
    if (error.code === "42501") return { ok: false, error: "You can't record a review for this project." };
    if (error.code === "22023") return { ok: false, error: `${error.message}.`, unexplained: trackIds(error.details) };
    console.error("recordReview:", error.code, error.message);
    return { ok: false, error: "Couldn't record the review. Try again." };
  }
  refresh();
  return { ok: true };
}

/**
 * Withdraws one approval (a `review_actions` id). withdraw_approval allows only the guest who approved (with a live
 * grant) or a studio member of the track.
 */
export async function withdrawApproval(actionId: unknown): Promise<ReviewResult> {
  if (typeof actionId !== "string" || !isUuid(actionId)) return INVALID;
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Open the share link again." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_approval", { p_action_id: actionId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: refusal(error.message, "You can't withdraw this approval.") };
    if (error.code === "22023") return { ok: false, error: "That approval is already withdrawn." };
    console.error("withdrawApproval:", error.code, error.message);
    return { ok: false, error: "Couldn't withdraw. Try again." };
  }
  refresh();
  return { ok: true };
}

/**
 * A client sets, changes or (with null or "") turns off their own new-version email address (#262, ADR 0014 point 10):
 * `{ projectId, email }`. set_version_email (security definer) checks the caller's live grant, the address and the
 * project's cap of 5; turning off always works. A full project refreshes too, so the card says so.
 */
export async function setVersionEmail(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const { projectId, email } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof projectId !== "string" || !isUuid(projectId)) return INVALID;
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Open the share link again." };
  const checked = checkVersionEmail(email ?? null);
  if (!checked.ok) return { ok: false, error: checked.error };

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_version_email", { p_project_id: projectId, p_email: checked.value ?? "" });
  if (error?.code === VERSION_EMAIL_CAP_CODE) {
    refresh();
    return { ok: false, error: VERSION_EMAIL_FULL };
  }
  if (error?.code === "22023") return { ok: false, error: VERSION_EMAIL_INVALID };
  if (error?.code === "42501") return { ok: false, error: "This link no longer works. Ask the engineer for a new one." };
  if (error) {
    console.error("setVersionEmail:", error.code, error.message);
    return { ok: false, error: "Couldn't save. Try again." };
  }
  refresh();
  return { ok: true };
}
