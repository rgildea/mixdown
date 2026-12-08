import "server-only";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { deleteFromStorageSoon } from "@/lib/storage";

// Cleanup for extra delivery files (#358): the database decides which rows go. Their objects are deleted by the audio
// worker from the ledger rows the delete wrote (ADR 0027), never here. Server-only, never a Server Action (it'd be a
// public endpoint).

/**
 * The project's removed files that no active delivery lists any more (after a release, a withdraw, an add and a
 * remove, so a failed cleanup is retried): their rows go (take_removed_delivery_files), and the worker is started to
 * delete their objects. Never throws: what's left is retried after the next one.
 */
export async function sweepRemovedFiles(projectId: string) {
  const { data, error } = await (await createClient()).rpc("take_removed_delivery_files", { p_project_id: projectId });
  if (error) {
    console.error("take_removed_delivery_files:", error.code, error.message);
    return;
  }
  if (data && data.length > 0) after(deleteFromStorageSoon);
}
