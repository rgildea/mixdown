import "server-only";
import { createClient } from "@/lib/supabase/server";
import { deleteDeliveryFileObject } from "@/lib/r2";

// Storage cleanup for extra delivery files (#358): the database decides which rows go and hands back their keys; these
// delete the objects. Server-only, never a Server Action (they'd be public endpoints).

/** Deletes objects the database handed back; a failure leaves an orphan for the sweep (#134), never a reachable file. */
export async function deleteObjects(keys: readonly (string | null | undefined)[]) {
  const results = await Promise.allSettled(keys.flatMap((k) => (k ? [deleteDeliveryFileObject(k)] : [])));
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length) console.error("delivery files: storage delete failed for", failed.length, "object(s)", failed[0]);
}

/**
 * The project's removed files that no active delivery lists any more (after a release, a withdraw, an add and a
 * remove, so a failed cleanup is retried): their rows go (take_removed_delivery_files), then their objects. Never throws: what's left is retried after the next one.
 */
export async function sweepRemovedFiles(projectId: string) {
  const { data, error } = await (await createClient()).rpc("take_removed_delivery_files", { p_project_id: projectId });
  if (error) {
    console.error("take_removed_delivery_files:", error.code, error.message);
    return;
  }
  await deleteObjects(data ?? []);
}
