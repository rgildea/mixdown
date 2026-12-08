// Delete one version (#138, ADR 0016): the rules shared by the Manage versions dialog and the deleteVersion Server Action.
// The database enforces every refusal; these only explain them and map its answers.

import { DELIVERED_DELETE, DELIVERED_DELETE_MESSAGE } from "./delivery-rules";

export type DeletableVersion = { id: string; version_number: number; comments: number; reviewed: boolean };

/** Why a version can't be deleted, shown beside its disabled trash icon; null when it can. */
export function deleteBlocker(v: Pick<DeletableVersion, "comments" | "reviewed">, versionCount: number): string | null {
  if (v.comments > 0) return `Has ${v.comments} ${v.comments === 1 ? "comment" : "comments"}`;
  if (v.reviewed) return "In a review";
  if (versionCount <= 1) return "Only version";
  return null;
}

/**
 * The version that is current after deleting `deletedId`: the current one if it stays, else the latest remaining
 * (what the database's trigger picks). Null when nothing would remain.
 */
export function currentAfterDelete<V extends { id: string; version_number: number }>(
  versions: readonly V[],
  deletedId: string,
  currentId: string | null,
): V | null {
  const rest = versions.filter((v) => v.id !== deletedId);
  const stays = rest.find((v) => v.id === currentId);
  if (stays) return stays;
  return rest.reduce<V | null>((best, v) => (best === null || v.version_number > best.version_number ? v : best), null);
}

/** What deleteVersion answers. Its audio is deleted by the audio worker from the ledger row the delete wrote (ADR 0027). */
export type DeleteVersionResult = { ok: true } | { ok: false; error: string };

export const VERSION_NOT_ALLOWED = "You can't delete this version. It may already be deleted.";

/** The database's answer (an error code and message, or the deleted row), mapped to a message. */
export function deleteVersionOutcome(db: {
  error: { code?: string; message?: string } | null;
  row: { object_key: string } | null;
}): DeleteVersionResult {
  const e = db.error;
  if (e) {
    if (e.code === "42501") return { ok: false, error: VERSION_NOT_ALLOWED };
    if (e.code === DELIVERED_DELETE) return { ok: false, error: DELIVERED_DELETE_MESSAGE };
    if (e.code === "MX422") {
      return { ok: false, error: "This is the track's only version. Delete the track instead." };
    }
    if (e.code === "23503") {
      return {
        ok: false,
        error: /comments/.test(e.message ?? "")
          ? "Someone commented on this version, so it can't be deleted. Delete the track instead."
          : "This version is in a review, so it can't be deleted. Delete the track instead.",
      };
    }
    return { ok: false, error: "Couldn't delete the version. Try again." };
  }
  if (!db.row) return { ok: false, error: VERSION_NOT_ALLOWED };
  return { ok: true };
}
