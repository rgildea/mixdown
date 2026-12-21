"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkClientMessage, checkClosingDate, checkLinkPassword, CLOSING_DATE_PAST } from "@/lib/link-rules";
import { isUuid } from "@/lib/comment-rules";
import { accessRefusal, checkAccess, PREVIEW_TOO_LONG } from "@/lib/access-rules";
import { pokeAudioWorker } from "@/lib/audio-worker-poke";

// Share links, one per project (ADR 0005, ADR 0017, #20). Server Actions are public endpoints: each authorizes itself, and RLS
// (studio members only) enforces it again in the database.

type Result = { ok: true } | { ok: false; error: string };

async function ownProject(projectId: unknown) {
  if (typeof projectId !== "string") return null;
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  return data ? { supabase, projectId: data.id } : null;
}

/**
 * Creates the project's link. The dialog always sends its two answers (#427), on a first share and after a revoke, and
 * they're saved first: if they're refused (a preview not made yet), no link is made, so the client never opens a project
 * set up differently than the studio chose. It also sends the link's own settings set before it existed (#619): the
 * message, the Comments switch and the closing date go in with the insert; a password follows through
 * set_link_password, the only writer of its hash. Callers that send none (E2E seeds) keep the defaults.
 */
export async function createShareLink(
  projectId: string,
  answers?: { paid: unknown; access: unknown },
  settings?: { password: unknown; closesAt: unknown; message: unknown; comments: unknown },
): Promise<Result> {
  const message = checkClientMessage(settings?.message ?? "");
  if (!message.ok) return message;
  const closesAt = checkClosingDate(settings?.closesAt ?? null, new Date());
  if (!closesAt.ok) return closesAt;
  const password = checkLinkPassword(settings?.password ?? "");
  if (!password.ok) return password;
  const comments = settings?.comments ?? true;
  if (typeof comments !== "boolean") return { ok: false, error: "Invalid request." };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };
  if (answers !== undefined) {
    const saved = await writeAccess(own, answers.paid, answers.access);
    if (!saved.ok) return saved;
  }

  // 192 bits of randomness, URL-safe. Stored so the engineer can re-copy it (Ryan's call, ADR 0005).
  const token = randomBytes(24).toString("base64url");
  const { data: link, error } = await own.supabase
    .from("share_links")
    .insert({
      project_id: own.projectId,
      token,
      client_message: message.value,
      clients_can_comment: comments,
      expires_at: closesAt.value,
    })
    .select("id")
    .single();
  if (error) {
    // 23505 = an active link already exists (made in another tab): its settings aren't these, so say so.
    if (error.code === "23505") return { ok: false, error: "This project already has a link. Reload the page." };
    if (error.code === "22023") return { ok: false, error: CLOSING_DATE_PAST };
    console.error("createShareLink:", error.code, error.message);
    return { ok: false, error: "Couldn't create the link. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);

  if (password.value !== null) {
    const { error: pwError } = await own.supabase.rpc("set_link_password", { p_link_id: link.id, p_password: password.value });
    if (pwError) {
      // The link exists and the dialog shows it with Password: None. Loud, so the studio adds it before sending the link.
      console.error("createShareLink password:", pwError.code);
      return { ok: false, error: "The link was made without its password. Add the password again before you send it." };
    }
  }
  return { ok: true };
}

export async function revokeShareLink(projectId: string, linkId: unknown): Promise<Result> {
  if (typeof linkId !== "string" || !isUuid(linkId)) return { ok: false, error: "Invalid request." };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  // The link the card shows, not whichever is active now (#380): if it was revoked and replaced meanwhile (another tab,
  // another member), revoking "the active link" would cut off the client the new link was just sent to. Final (ADR 0005).
  const { data, error } = await own.supabase
    .from("share_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", linkId)
    .eq("project_id", own.projectId)
    .is("revoked_at", null)
    .select("id");
  if (error) {
    console.error("revokeShareLink:", error.code, error.message);
    return { ok: false, error: "Couldn't revoke the link. Try again." };
  }
  if (data.length === 0) return { ok: false, error: "This link was already revoked. Reload the page." };
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

// The link's settings (#230, mockup A). Each link has its own (RG): they're written to the project's active link, and a
// new link starts with no message and comments on. Members only: ownProject scopes to the user's workspace, and the
// update policy (active links of members' projects) and column grant enforce it again.

export async function saveClientMessage(projectId: string, linkId: unknown, message: unknown): Promise<Result> {
  const checked = checkClientMessage(message);
  if (!checked.ok) return { ok: false, error: checked.error };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  if (typeof linkId !== "string" || !isUuid(linkId)) return { ok: false, error: "Invalid request." };
  // The link the card shows, not whichever is active now: a link revoked and replaced meanwhile must not hand its note
  // to the new link's client.
  const { data, error } = await own.supabase
    .from("share_links")
    .update({ client_message: checked.value })
    .eq("id", linkId)
    .eq("project_id", own.projectId)
    .is("revoked_at", null)
    .select("id");
  if (!error && data.length === 0) return { ok: false, error: "This link was revoked. Reload the page." };
  if (error) {
    console.error("saveClientMessage:", error.code, error.message);
    return { ok: false, error: "Couldn't save the message. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

export async function setClientsCanComment(projectId: string, linkId: unknown, on: unknown): Promise<Result> {
  if (typeof on !== "boolean" || typeof linkId !== "string" || !isUuid(linkId)) return { ok: false, error: "Invalid request." };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { data, error } = await own.supabase
    .from("share_links")
    .update({ clients_can_comment: on })
    .eq("id", linkId)
    .eq("project_id", own.projectId)
    .is("revoked_at", null)
    .select("id");
  if (!error && data.length === 0) return { ok: false, error: "This link was revoked. Reload the page." };
  if (error) {
    console.error("setClientsCanComment:", error.code, error.message);
    return { ok: false, error: "Couldn't change comments. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

/**
 * Sets, moves or clears the link's closing date (#608, ADR 0028): an ISO moment (the end of the picked day in the
 * studio's time zone, worked out in the browser) or null. A link whose date has passed is still the project's active
 * link, so moving or clearing the date reopens it; a revoked one can't be changed (update policy). The database refuses
 * a date that isn't in the future (22023) whatever this action lets through.
 */
export async function setLinkClosingDate(projectId: string, linkId: unknown, closesAt: unknown): Promise<Result> {
  if (typeof linkId !== "string" || !isUuid(linkId)) return { ok: false, error: "Invalid request." };
  const checked = checkClosingDate(closesAt, new Date());
  if (!checked.ok) return checked;
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { data, error } = await own.supabase
    .from("share_links")
    .update({ expires_at: checked.value })
    .eq("id", linkId)
    .eq("project_id", own.projectId)
    .is("revoked_at", null)
    .select("id");
  if (error) {
    if (error.code === "22023") return { ok: false, error: CLOSING_DATE_PAST };
    console.error("setLinkClosingDate:", error.code, error.message);
    return { ok: false, error: "Couldn't save the date. Try again." };
  }
  if (data.length === 0) return { ok: false, error: "This link was revoked. Reload the page." };
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

/**
 * Sets, changes or removes (empty) the link's password (#428, ADR 0028 points 9 and 13). set_link_password checks
 * membership, the link and the rules again, and keeps only a bcrypt hash. The password is passed on and dropped: never
 * logged, never in a URL.
 */
export async function setLinkPassword(projectId: string, linkId: unknown, password: unknown): Promise<Result> {
  if (typeof linkId !== "string" || !isUuid(linkId)) return { ok: false, error: "Invalid request." };
  const checked = checkLinkPassword(password);
  if (!checked.ok) return checked;
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { error } = await own.supabase.rpc("set_link_password", { p_link_id: linkId, p_password: checked.value ?? "" });
  if (error) {
    // The message names the rule, never the password.
    if (error.code === "22023") return { ok: false, error: "This link was revoked, or the password isn't allowed. Reload the page." };
    if (error.code === "42501") return { ok: false, error: "Link not found. Reload the page." };
    console.error("setLinkPassword:", error.code);
    return { ok: false, error: "Couldn't save the password. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

/** Removes one client's new-version email address (#262, mockup 262-share; no confirm: the client can add it again). */
export async function removeVersionEmail(projectId: string, userId: string): Promise<Result> {
  if (!isUuid(userId)) return { ok: false, error: "Address not found." };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };
  // remove_version_email checks membership again in the database and returns false for anyone else.
  const { data, error } = await own.supabase.rpc("remove_version_email", { p_project_id: own.projectId, p_user_id: userId });
  if (error) {
    console.error("removeVersionEmail:", error.code, error.message);
    return { ok: false, error: "Couldn't remove the address. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return data ? { ok: true } : { ok: false, error: "Address not found." };
}

/**
 * What clients get before release (#427, ADR 0025): "Get paid before files go out?" and Listen only / Open / Preview,
 * saved together by set_client_access, which checks membership again and refuses Open while released files wait for
 * payment and Preview while a preview isn't made.
 */
export async function saveClientAccess(projectId: string, paid: unknown, access: unknown): Promise<Result> {
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };
  const saved = await writeAccess(own, paid, access);
  if (saved.ok) revalidatePath(`/projects/${own.projectId}`);
  return saved;
}

async function writeAccess(
  own: NonNullable<Awaited<ReturnType<typeof ownProject>>>,
  paid: unknown,
  access: unknown,
): Promise<Result> {
  const checked = checkAccess(paid, access);
  if (!checked.ok) return checked;
  const { error } = await own.supabase.rpc("set_client_access", {
    p_project_id: own.projectId,
    p_payment_required: checked.paid,
    p_access: checked.access,
  });
  if (error?.code === "MX424") return { ok: false, error: await missingPreviews(own) };
  if (error) {
    if (!["MX402", "23514"].includes(error.code)) console.error("saveClientAccess:", error.code, error.message);
    return { ok: false, error: accessRefusal(error.code) };
  }
  return { ok: true };
}

/**
 * Preview refused because a track's current version has no preview (MX424): the studio's words for it, after starting
 * again any that gave up. A full-quality project shows no preview line, so it has no Try again of its own (#847).
 */
async function missingPreviews(own: NonNullable<Awaited<ReturnType<typeof ownProject>>>): Promise<string> {
  const { data: tracks, error } = await own.supabase
    .from("tracks")
    .select("current_version_id")
    .eq("project_id", own.projectId);
  if (error) throw error;
  const { data: states, error: statesError } = await own.supabase.rpc("version_preview_states", {
    p_version_ids: tracks.flatMap((t) => t.current_version_id ?? []),
  });
  if (statesError) throw statesError;
  if (states.some((s) => s.state === "too_long")) return PREVIEW_TOO_LONG;
  const gaveUp = states.filter((s) => s.state === "gave_up");
  for (const { version_id } of gaveUp) {
    const { error: retryError } = await own.supabase.rpc("retry_preview", { p_version_id: version_id });
    if (retryError) throw retryError;
  }
  if (gaveUp.length > 0) after(() => pokeAudioWorker("retry"));
  return accessRefusal("MX424");
}
