"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkClientMessage } from "@/lib/link-rules";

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

export async function createShareLink(projectId: string): Promise<Result> {
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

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

export async function revokeShareLink(projectId: string): Promise<Result> {
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { error } = await own.supabase
    .from("share_links")
    .update({ revoked_at: new Date().toISOString() })
    .eq("project_id", own.projectId)
    .is("revoked_at", null);
  if (error) {
    console.error("revokeShareLink:", error.code, error.message);
    return { ok: false, error: "Couldn't revoke the link. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

// The link's settings (#230, mockup A). They live on the project, so they carry over to a new link. Members only:
// ownProject scopes to the user's workspace, and the update policy and column grant enforce it again.

export async function saveClientMessage(projectId: string, message: unknown): Promise<Result> {
  const checked = checkClientMessage(message);
  if (!checked.ok) return { ok: false, error: checked.error };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { error } = await own.supabase.from("projects").update({ client_message: checked.value }).eq("id", own.projectId);
  if (error) {
    console.error("saveClientMessage:", error.code, error.message);
    return { ok: false, error: "Couldn't save the message. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}

export async function setClientsCanComment(projectId: string, on: unknown): Promise<Result> {
  if (typeof on !== "boolean") return { ok: false, error: "Invalid request." };
  const own = await ownProject(projectId);
  if (!own) return { ok: false, error: "Project not found." };

  const { error } = await own.supabase.from("projects").update({ clients_can_comment: on }).eq("id", own.projectId);
  if (error) {
    console.error("setClientsCanComment:", error.code, error.message);
    return { ok: false, error: "Couldn't change comments. Try again." };
  }
  revalidatePath(`/projects/${own.projectId}`);
  return { ok: true };
}
