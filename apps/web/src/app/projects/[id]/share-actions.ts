"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";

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
