// Projects (ADR 0017, #199): the rules shared by the forms, the Server Actions and the project Route Handler.

import { isUuid } from "./comment-rules";
import type { ProjectStatus } from "./review-rules";

export const TEXT_MAX = 200;

/** A browser tab title (#686, WCAG 2.4.2 Page Titled): the page first, then its project where there is one, then the app. */
export function pageTitle(...parts: string[]): string {
  return [...parts, "Mixdown"].join(" · ");
}

export type ProjectDetails = { title: string; artist: string | null; clientName: string | null };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** A title (project or track): 1–200 characters once trimmed. */
export function parseTitle(v: unknown, what = "Title"): Parsed<string> {
  const t = text(v);
  if (t.length < 1 || t.length > TEXT_MAX) return { ok: false, error: `${what} must be 1–200 characters.` };
  return { ok: true, value: t };
}

/** Title, Artist (shown to clients) and Client (studio only). Empty optional fields become null. */
export function parseProjectDetails(input: unknown): Parsed<ProjectDetails> {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const title = parseTitle(o.title);
  if (!title.ok) return title;
  const artist = text(o.artist);
  const clientName = text(o.clientName);
  if (artist.length > TEXT_MAX) return { ok: false, error: "Artist must be 200 characters or fewer." };
  if (clientName.length > TEXT_MAX) return { ok: false, error: "Client must be 200 characters or fewer." };
  return { ok: true, value: { title: title.value, artist: artist || null, clientName: clientName || null } };
}

/** Track order: position, then created_at for ties (two uploads at once can share a position). */
export function sortTracks<T extends { position: number; created_at: string }>(tracks: readonly T[]): T[] {
  return [...tracks].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
}

/** "01", "02" … "10", "100": the track number shown in a track sheet, 1-based. */
export function trackNumber(index: number): string {
  return String(index + 1).padStart(2, "0");
}

/** "Empty", "1 track", "4 tracks". */
export function trackCount(n: number): string {
  return n === 0 ? "Empty" : `${n} ${n === 1 ? "track" : "tracks"}`;
}

export type HeaderAction = "add-track" | "share" | "release";

/**
 * The project header's one amber button (#696): the project's next step. No tracks: add them ("add-track": the empty
 * state's Choose files, #534). Tracks but no mix yet: none; Share shows but has nothing to play yet (#534), and each track's player slot
 * has its Upload mix. Mixes but no live link:
 * Share (released files too: clients collect them through the link). Every track approved and nothing released: Release
 * files. Otherwise none, so amber never marks a step that's done.
 */
export function headerAction(p: {
  tracks: number;
  /** Tracks with a mix. */
  mixes: number;
  liveLink: boolean;
  allApproved: boolean;
  released: boolean;
}): HeaderAction | null {
  if (p.tracks === 0) return "add-track";
  if (p.mixes === 0) return null;
  if (!p.liveLink) return "share";
  if (p.allApproved && !p.released) return "release";
  return null;
}

/** The newest activity in a project: its own creation or its latest track's. */
export function lastUpdated(project: { created_at: string }, tracks: readonly { created_at: string }[]): string {
  return tracks.reduce((latest, t) => (t.created_at > latest ? t.created_at : latest), project.created_at);
}

/**
 * UPDATED on the Projects list (#697): "Just now", "5 min ago", "2 h ago", "3 d ago" for the last week, then null so
 * the caller shows the date. A time ahead of `now` (another device's clock) reads "Just now".
 */
export function relativeAge(iso: string, now: number): string | null {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days} d ago` : null;
}

/** A project's status on the Projects list (#697): its review status, or how far its delivery has gone. */
export type ListStatus = ProjectStatus | { kind: "payment" } | { kind: "released" };

/**
 * The furthest state a project has reached (#697): an active delivery wins over the review status, Waiting for
 * payment until the studio marks it paid, then Released, even with a newer mix in review.
 */
export function listStatus(review: ProjectStatus, delivery: { payment: string; paid_at: string | null } | null): ListStatus {
  if (!delivery) return review;
  return delivery.payment === "required" && delivery.paid_at === null ? { kind: "payment" } : { kind: "released" };
}

/** What deleteProject answers. Its audio is deleted by the audio worker from the ledger rows the delete wrote (ADR 0027). */
export type DeleteProjectResult = { ok: true; title: string } | { ok: false; error: string };

export const PROJECT_NOT_ALLOWED = "You can't delete this project. It may already be deleted.";

/** Files were released after the dialog's page loaded: the dialog now lists the delivery, so the studio sees it go (#934). */
export const PROJECT_NEWLY_RELEASED = "Files were released since you opened this. Check the list above, then delete again.";

/**
 * No row: not this user's project, or already gone (RLS makes both look the same). `withdrawn`: this try withdrew the
 * project's delivery first (#934), which a failed delete doesn't undo.
 */
export function deleteProjectOutcome(db: { row: { title: string } | null; error: boolean; withdrawn: boolean }): DeleteProjectResult {
  if (db.withdrawn && !db.row) return { ok: false, error: "The delivery is withdrawn, but the project wasn't deleted. Try again." };
  if (db.error) return { ok: false, error: "Couldn't delete the project. Try again." };
  if (!db.row) return { ok: false, error: PROJECT_NOT_ALLOWED };
  return { ok: true, title: db.row.title };
}

/**
 * Which track the client's project view opens (#20), as an index into `tracks` (in track order). `?track=<id>` names the
 * track (stable when tracks are added, deleted or reordered; a repeated param uses the first) and opens it if it's in the
 * project and playable (has a mix), else the first playable track. When nothing is playable it opens track 1 (its empty
 * state); -1 only when the project has no tracks.
 */
export function pickTrack(tracks: readonly { id: string; playable: boolean }[], param: string | string[] | undefined): number {
  if (tracks.length === 0) return -1;
  const raw = Array.isArray(param) ? param[0] : param;
  if (typeof raw === "string") {
    const i = tracks.findIndex((t) => t.id === raw);
    if (i !== -1 && tracks[i].playable) return i;
  }
  const first = tracks.findIndex((t) => t.playable);
  return first === -1 ? 0 : first;
}

/**
 * The player's Previous and Next track (#105, #226): the nearest playable track (with a mix) before and after `open`, in
 * track order, as indexes into `tracks`; null at either end, and both null on a single or when `open` isn't a track.
 */
export function neighbourTracks(tracks: readonly { playable: boolean }[], open: number): { prev: number | null; next: number | null } {
  if (tracks.length < 2 || open < 0 || open >= tracks.length) return { prev: null, next: null };
  let prev: number | null = null;
  for (let i = open - 1; i >= 0; i--) if (tracks[i].playable) { prev = i; break; }
  let next: number | null = null;
  for (let i = open + 1; i < tracks.length; i++) if (tracks[i].playable) { next = i; break; }
  return { prev, next };
}

/**
 * Which track the studio's project page selects (#246): like the client's view, `?track=<id>` names the track, but the
 * studio may select one with no mix yet (to upload its first). Unknown or missing: the first playable track, else track 1.
 * -1 only when the project has no tracks.
 */
export function pickStudioTrack(tracks: readonly { id: string; playable: boolean }[], param: string | string[] | undefined): number {
  const raw = Array.isArray(param) ? param[0] : param;
  const i = typeof raw === "string" ? tracks.findIndex((t) => t.id === raw) : -1;
  return i !== -1 ? i : pickTrack(tracks, undefined);
}

/** The project page with a track selected (#246), the studio's place for one track since the track page went away. */
export function trackHref(projectId: string, trackId: string, opts: { v?: string | number; t?: string | number } = {}): string {
  const q = new URLSearchParams({ track: trackId });
  if (opts.v !== undefined && opts.v !== "") q.set("v", String(opts.v));
  if (opts.t !== undefined && opts.t !== "") q.set("t", String(opts.t));
  return `/projects/${projectId}?${q}`;
}

/** setArchived's `archived` (#136): true or false, nothing else. */
export function parseArchive(input: unknown): Parsed<boolean> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "Invalid request." };
  const { archived } = input as Record<string, unknown>;
  return typeof archived === "boolean" ? { ok: true, value: archived } : { ok: false, error: "Invalid request." };
}

/** Whose link the archived banner says still works (#136 mockup): "J.M.'s link", or "Your client's link". */
export function clientLinkPhrase(clientName: string | null): string {
  return clientName ? `${clientName}’s link` : "Your client’s link";
}

// ---------- Reorder tracks (#261, ADR 0016) ----------

/** `list` with the item at `from` moved to `to` (both clamped into range). A new array; the input is untouched. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (out.length === 0) return out;
  const f = Math.min(Math.max(Math.trunc(from), 0), out.length - 1);
  const t = Math.min(Math.max(Math.trunc(to), 0), out.length - 1);
  const [item] = out.splice(f, 1);
  out.splice(t, 0, item);
  return out;
}

/** reorderTracks' `{ trackIds: [uuid, …] }`: at most 500, each once. */
export function parseTrackOrder(input: unknown): Parsed<string[]> {
  const bad = { ok: false as const, error: "Invalid request." };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return bad;
  const { trackIds } = input as Record<string, unknown>;
  if (!Array.isArray(trackIds) || trackIds.length > 500) return bad;
  if (!trackIds.every((id): id is string => typeof id === "string" && isUuid(id))) return bad;
  const lower = trackIds.map((id) => id.toLowerCase());
  if (new Set(lower).size !== lower.length) return bad;
  return { ok: true, value: lower };
}

export type ReorderResult = { ok: true } | { ok: false; error: string };
export const REORDER_STALE = "The track list changed. Reload and try again.";

/** The reorder_tracks RPC's outcome as a message: 42501 (not allowed), 22023 (a stale list). */
export function reorderTracksOutcome(error: { code?: string } | null): ReorderResult {
  if (!error) return { ok: true };
  if (error.code === "42501") return { ok: false, error: "You can't reorder this project's tracks." };
  if (error.code === "22023") return { ok: false, error: REORDER_STALE };
  return { ok: false, error: "Couldn't save the new order. Try again." };
}
