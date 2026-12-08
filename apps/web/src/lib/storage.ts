import "server-only";
import { createClient } from "@/lib/supabase/server";
import { pokeAudioWorker } from "@/lib/audio-worker-poke";
import {
  earlyRefusal,
  parseStorageFull,
  STORAGE_FULL,
  storageRefusal,
  storageUsage,
  type StorageUsage,
  TOO_MANY_CANCELLED,
  TOO_MANY_CANCELLED_MESSAGE,
  UPLOAD_EXPIRED,
} from "@/lib/storage-rules";

// The storage cap (#573, ADR 0027), server side: reserve before signing, read the usage, and start the worker that
// deletes what a delete left in the ledger. The database decides everything; these call it as the signed-in user.
// Server-only, never Server Actions themselves (they'd be public endpoints).

export type Reserved = { ok: true } | { ok: false; error: string; retryable: boolean; restart?: boolean };

/**
 * Reserves room for the keys about to be signed (reserve_storage): an upload's file, and an AIFF's copy with it. The
 * refusal names the room left (ADR 0027 point 7), counting `fileBytes` (what the engineer picked) as the file.
 */
export async function reserveStorage(items: { key: string; size: number }[], fileBytes: number): Promise<Reserved> {
  const { error } = await (await createClient()).rpc("reserve_storage", { p_items: items });
  if (!error) return { ok: true };
  if (error.code === STORAGE_FULL) {
    const room = parseStorageFull(error);
    return { ok: false, retryable: false, error: room ? storageRefusal(fileBytes, room.left, room.limit) : "Not enough room in your studio for this file." };
  }
  if (error.code === TOO_MANY_CANCELLED) return { ok: false, retryable: false, error: TOO_MANY_CANCELLED_MESSAGE };
  // The key is held, being deleted or due to the worker: a fresh upload gets a new key.
  if (error.code === UPLOAD_EXPIRED) return { ok: false, retryable: true, restart: true, error: "This upload has expired. Try again." };
  console.error("reserve_storage:", error.code, error.message);
  return { ok: false, retryable: true, error: "Couldn't start the upload. Try again." };
}

/**
 * The workspace's usage (workspace_storage), in bytes: used and limit; of the used, deletes the worker clears within the
 * hour, and what uploads in progress or left unfinished hold (until the worker's 2-hour check). Null if it couldn't be read.
 */
export async function workspaceStorage(workspaceId: string): Promise<{ used: number; limit: number; pendingDelete: number; held: number } | null> {
  const { data, error } = await (await createClient()).rpc("workspace_storage", { p_workspace_id: workspaceId }).maybeSingle();
  if (error || !data) {
    if (error) console.error("workspace_storage:", error.code, error.message);
    return null;
  }
  return { used: data.used_bytes, limit: data.limit_bytes, pendingDelete: data.pending_delete_bytes, held: data.held_bytes };
}

/** The early check before any hashing (ADR 0027 point 7): the refusal, or null when it fits or the usage can't be read. */
export async function earlyStorageRefusal(workspaceId: string, bytes: number): Promise<string | null> {
  const usage = await workspaceStorage(workspaceId);
  return usage ? earlyRefusal(bytes, usage) : null; // reserve_storage still decides
}

/**
 * After a delete: the database wrote delete rows; the worker deletes the objects (ADR 0027 point 4). Started at once,
 * from after(), as uploads do; pg_cron's poke catches a miss on production within a minute.
 */
export function deleteFromStorageSoon(): Promise<void> {
  return pokeAudioWorker("delete");
}

/** The usage display's numbers (#573), or null when they can't be read (the page shows nothing rather than failing). */
export async function studioUsage(workspaceId: string): Promise<StorageUsage | null> {
  const usage = await workspaceStorage(workspaceId);
  return usage ? storageUsage(usage) : null;
}
