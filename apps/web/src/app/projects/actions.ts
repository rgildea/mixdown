"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { parseProjectDetails, parseTitle } from "@/lib/project-rules";
import type { Result } from "./upload-actions";

// Server Actions are public endpoints and their arguments are untrusted (anyone can POST them). Each one
// authorizes itself and validates everything it is given. RLS and the composite FK (ADR 0017) are the real
// boundary: these only turn their refusals into messages. The upload itself: ./upload-actions.ts.

const fail = (error: string, retryable = false) => ({ ok: false as const, error, retryable });

/**
 * New project (#199): title, artist and client; the notes row comes from the database's trigger. Refreshes Projects
 * (ADR 0022) before the dialog opens the new project, so Back finds it in the list (#888).
 */
export async function createProject(input: {
  title: string;
  artist: string;
  clientName: string;
}): Promise<Result<{ projectId: string }>> {
  const parsed = parseProjectDetails(input);
  if (!parsed.ok) return fail(parsed.error);
  const { title, artist, clientName } = parsed.value;

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .insert({ workspace_id: workspace.id, title, artist })
    .select("id")
    .single();
  if (error || !data) {
    console.error("createProject:", error?.code, error?.message);
    return fail("Couldn't create the project. Try again.", true);
  }
  if (clientName) {
    const { error: notesError } = await supabase
      .from("project_studio_notes")
      .update({ client_name: clientName })
      .eq("project_id", data.id);
    // The project exists either way; the client name can be added from Edit details.
    if (notesError) console.error("createProject notes:", notesError.code, notesError.message);
  }
  refresh();
  return { ok: true, projectId: data.id };
}

/** A new track at the end of a project of the user's own workspace (position comes from the database). */
export async function createTrack(input: { projectId: string; title: string }): Promise<Result<{ trackId: string }>> {
  const title = parseTitle(input?.title, "Track title");
  if (!title.ok) return fail(title.error);
  if (typeof input?.projectId !== "string" || !isUuid(input.projectId)) return fail("That project doesn't exist.");

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tracks")
    .insert({ workspace_id: workspace.id, project_id: input.projectId, title: title.value })
    .select("id")
    .single();
  if (error || !data) {
    console.error("createTrack:", error?.code, error?.message);
    // 23503: no such project in this workspace (the composite FK).
    return error?.code === "23503" ? fail("That project doesn't exist.") : fail("Couldn't create the track. Try again.", true);
  }
  return { ok: true, trackId: data.id };
}
