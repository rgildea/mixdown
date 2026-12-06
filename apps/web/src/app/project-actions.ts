"use server";

import { DELIVERED_DELETE, DELIVERED_DELETE_MESSAGE } from "@/lib/delivery-rules";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { deleteDeliveryFileObjects, deleteTrackObjects } from "@/lib/r2";
import { deliveryFilePrefix } from "@/lib/delivery-file-rules";
import { isUuid } from "@/lib/comment-rules";
import { deleteTrackOutcome, parseTrackIds, trackPrefix, type DeleteTrackResult } from "@/lib/track-delete-rules";
import {
  deleteProjectOutcome,
  parseArchive,
  parseProjectDetails,
  parseTitle,
  parseTrackOrder,
  reorderTracksOutcome,
  type DeleteProjectResult,
} from "@/lib/project-rules";

// The studio's edits to a project and its tracks (ADR 0016, ADR 0017), as Server Actions that save and call refresh()
// (ADR 0022, #397): the response carries the re-rendered page, so every part of it (the track sheet, the heading's track
// number, Record client review) shows the database's order and names. The playing <audio> keeps playing (#393).
//
// Server Actions are public endpoints and their arguments are untrusted. Each checks the session and validates its input
// with the `*-rules.ts` checks the routes used; RLS and the database's functions decide who may (members of the
// project's workspace only; anyone else changes nothing), and these only turn their refusals into messages. Ids and
// storage prefixes come from rows the database returned, never from the request. Next checks the Origin.

type Result = { ok: true } | { ok: false; error: string };

const BAD = { ok: false as const, error: "Invalid request." };
const ENDED = { ok: false as const, error: "Your session ended. Sign in again." };
const fields = (input: unknown) => (typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {});
const uuid = (v: unknown): v is string => typeof v === "string" && isUuid(v);

/**
 * The project's whole running order (#261): `{ projectId, trackIds }`. public.reorder_tracks decides who may and refuses
 * a list that isn't exactly the project's tracks (a page loaded before a track was added or deleted).
 */
export async function reorderTracks(input: unknown): Promise<Result> {
  const { projectId } = fields(input);
  const order = parseTrackOrder(input);
  if (!uuid(projectId) || !order.ok) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { error } = await (await createClient()).rpc("reorder_tracks", { project_id: projectId, track_ids: order.value });
  if (error && error.code !== "42501" && error.code !== "22023") console.error("reorderTracks:", error.code, error.message);
  const r = reorderTracksOutcome(error);
  if (r.ok) refresh();
  return r;
}

/** Archive (`archived: true`) or unarchive a project (#136): `{ projectId, archived }`. Archiving again moves the date to now. */
export async function setArchived(input: unknown): Promise<Result> {
  const { projectId } = fields(input);
  const archived = parseArchive(input);
  if (!uuid(projectId) || !archived.ok) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { data, error } = await (await createClient())
    .from("projects")
    .update({ archived_at: archived.value ? new Date().toISOString() : null })
    .eq("id", projectId)
    .select("id");
  if (error) console.error("setArchived:", error.code, error.message);
  if (error) return { ok: false, error: "Couldn't save. Try again." };
  if (!data.length) return { ok: false, error: "You can't change this project." };
  refresh();
  return { ok: true };
}

/** Edit details (#199): `{ projectId, title, artist, clientName }`; title and artist on projects, the client in project_studio_notes. */
export async function saveProjectDetails(input: unknown): Promise<Result> {
  const { projectId } = fields(input);
  if (!uuid(projectId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const parsed = parseProjectDetails(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { title, artist, clientName } = parsed.value;

  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").update({ title, artist }).eq("id", projectId).select("id");
  if (error) console.error("saveProjectDetails:", error.code, error.message);
  if (error) return { ok: false, error: "Couldn't save. Try again." };
  if (!data.length) return { ok: false, error: "You can't edit this project." };
  refresh();

  const notes = await supabase.from("project_studio_notes").update({ client_name: clientName }).eq("project_id", projectId);
  if (notes.error) {
    console.error("saveProjectDetails: notes:", notes.error.code, notes.error.message);
    return { ok: false, error: "Saved the title and artist, but not the client. Try again." };
  }
  return { ok: true };
}

/**
 * Delete a project and every track in it (ADR 0017): `{ projectId }`. Reads the track ids through RLS, deletes the project
 * (the tracks, versions, comments, links and notes cascade), then each track's audio in R2. A track added between the read
 * and the delete leaves orphans for the sweep (#134), never a reachable track. No refresh: the dialog leaves the page.
 */
export async function deleteProject(input: unknown): Promise<DeleteProjectResult> {
  const { projectId } = fields(input);
  if (!uuid(projectId)) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const supabase = await createClient();
  // Without the track ids the audio couldn't be cleaned up after the cascade, so stop before deleting anything.
  const { data: tracks, error: readError } = await supabase.from("tracks").select("id").eq("project_id", projectId);
  if (readError) {
    console.error("deleteProject: track read failed:", readError.code, readError.message);
    return deleteProjectOutcome({ row: null, error: true }, null);
  }
  const { data, error } = await supabase.from("projects").delete().eq("id", projectId).select("id, workspace_id, title");
  // An active delivery (#103) holds the project.
  if (error?.code === DELIVERED_DELETE) return { ok: false, error: "This project has a released delivery. Withdraw it first." };
  if (error) console.error("deleteProject:", error.code, error.message);
  const row = data?.[0] ?? null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    const results = await Promise.allSettled([
      ...(tracks ?? []).map((s) => deleteTrackObjects(trackPrefix({ workspace_id: row.workspace_id, id: s.id }))),
      // Its extra delivery files (#358): the rows went with the project.
      deleteDeliveryFileObjects(deliveryFilePrefix(row)),
    ]);
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length) console.error("deleteProject: R2 cleanup failed for", failed.length, "folder(s) of", row.id);
    r2 = { ok: failed.length === 0 };
  }
  return deleteProjectOutcome({ row, error: Boolean(error) }, r2);
}

/**
 * Rename a track (#137): `{ trackId, title }`. Only `title` and `current_version_id` are granted, and the policy admits
 * members of the track's own workspace, so a guest or another studio updates no row and gets the same refusal as a track
 * that doesn't exist.
 */
export async function renameTrack(input: unknown): Promise<Result> {
  const { trackId, title: raw } = fields(input);
  if (!uuid(trackId)) return BAD;
  const title = parseTitle(raw, "Track title");
  if (!title.ok) return { ok: false, error: title.error };
  if (!(await getSessionUser())) return ENDED;
  const { data, error } = await (await createClient()).from("tracks").update({ title: title.value }).eq("id", trackId).select("id");
  if (error?.code === "42501" || (!error && data.length === 0)) return { ok: false, error: "You can't rename this track." };
  if (error) {
    console.error("renameTrack:", error.code, error.message);
    return { ok: false, error: "Couldn't rename the track. Try again." };
  }
  refresh();
  return { ok: true };
}

/**
 * Delete a track (ADR 0016, #25): `{ trackId }`. The row first, through RLS, then its R2 folder: the prefix comes from
 * the deleted row's own columns. If R2 fails, the track stays deleted and the leftovers wait for the sweep (#134).
 */
export async function deleteTrack(input: unknown): Promise<DeleteTrackResult> {
  const { trackId } = fields(input);
  if (!uuid(trackId)) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const { data, error } = await (await createClient()).from("tracks").delete().eq("id", trackId).select("id, workspace_id, title");
  // The active delivery lists it (#103): say so rather than "try again".
  if (error?.code === DELIVERED_DELETE) return { ok: false, error: DELIVERED_DELETE_MESSAGE };
  if (error) console.error("deleteTrack:", error.code, error.message);
  const row = data?.[0] ?? null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    try {
      await deleteTrackObjects(trackPrefix(row));
      r2 = { ok: true };
    } catch (e) {
      console.error("deleteTrack: R2 cleanup failed for", trackPrefix(row), e);
      r2 = { ok: false };
    }
    refresh();
  }
  return deleteTrackOutcome({ row, error: Boolean(error) }, r2);
}

/**
 * Cancel all's new tracks (#344), in one request (#351): `{ trackIds }`. One delete and one refresh() for them all, where
 * deleteTrack per track made N requests, each re-rendering the page. RLS decides which the user may delete (the rest
 * are left alone); `removed` names the ones that went. Their audio goes from storage too, as deleteTrack's does (a
 * failure there leaves files for the sweep, #134; nobody can reach them).
 */
export async function deleteTracks(input: unknown): Promise<{ ok: true; removed: string[] } | { ok: false; error: string }> {
  const trackIds = parseTrackIds(fields(input).trackIds);
  if (!trackIds) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const { data, error } = await (await createClient()).from("tracks").delete().in("id", trackIds).select("id, workspace_id");
  if (error) {
    console.error("deleteTracks:", error.code, error.message);
    return { ok: false, error: "Couldn't remove the tracks. Try again." };
  }
  const rows = data ?? [];
  await Promise.all(
    rows.map((row) =>
      deleteTrackObjects(trackPrefix(row)).catch((e) => console.error("deleteTracks: R2 cleanup failed for", trackPrefix(row), e)),
    ),
  );
  if (rows.length > 0) refresh();
  return { ok: true, removed: rows.map((r) => r.id) };
}
