"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkClientMessage, checkClosingDate, checkLinkPassword, CLOSING_DATE_PAST } from "@/lib/link-rules";
import { isUuid } from "@/lib/comment-rules";
import { accessRefusal, checkAccess } from "@/lib/access-rules";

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
 * set up differently than the studio chose. Callers that send none (E2E seeds) keep the project's settings.
 */
export async function createShareLink(projectId: string, answers?: { paid: unknown; access: unknown }): Promise<Result> {
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };
  if (answers !== undefined) {
    const saved = await writeAccess(own, answers.paid, answers.access);
    if (!saved.ok) return saved;
  }

  // 192 bits of randomness, URL-safe. Stored so the engineer can re-copy it (Ryan's call, ADR 0005).
  const token = randomBytes(24).toString("base64url");
  const { error } = await own.supabase.from("share_links").insert({ project_id: own.projectId, token });
  // 23505 = an active link already exists (e.g. a double click): fine, the page shows it.
  if (error && error.code !== "23505") {
    console.error("createShareLink:", error.code, error.message);
    return { ok: false, error: "Couldn't create the link. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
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
  if (error) {
    if (!["MX424", "MX402", "23514"].includes(error.code)) console.error("saveClientAccess:", error.code, error.message);
    return { ok: false, error: accessRefusal(error.code) };
  }
  return { ok: true };
}
