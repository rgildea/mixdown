"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import type { Result } from "../upload-actions";

// Server Actions are public endpoints and their arguments are untrusted (anyone can POST them).
// Each one authorizes itself and validates everything it is given. The upload itself: ../upload-actions.ts.

const fail = (error: string, retryable = false) => ({ ok: false as const, error, retryable });

export async function createSong(input: {
  title: string;
  clientName: string;
}): Promise<Result<{ songId: string }>> {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const clientName = typeof input?.clientName === "string" ? input.clientName.trim() : "";
  if (title.length < 1 || title.length > 200) return fail("Title must be 1–200 characters.");
  if (clientName.length > 200) return fail("Client name must be 200 characters or fewer.");

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("songs")
    .insert({ workspace_id: workspace.id, title, client_name: clientName || null })
    .select("id")
    .single();

  if (error || !data) {
    console.error("createSong:", error?.code, error?.message);
    return fail("Couldn't create the song. Try again.", true);
  }
  return { ok: true, songId: data.id };
}
