"use client";

import { createContext, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Button, ButtonLink, Card, cx, ErrorText, Input, Popover, Switch, tagClasses, Tooltip } from "@/components/ui";
import { WaveformPlayer } from "@/components/waveform-player";
import { getPickedVersion, setPickedVersion } from "@/components/picked-version";
import { MediaSession, Transport, useMediaTime, usePlaying, type TrackLink } from "@/components/transport";
import { useLoop } from "@/components/use-loop";
import { fitsVersion, outsideRange, type LoopRange } from "@/lib/loop-rules";
import { useProjectPlayer } from "@/components/project-player";
import { VersionSwitcher } from "@/components/version-switcher";
import { AbButton } from "@/components/ab-button";
import { abTarget } from "@/lib/ab-rules";
import { DownloadIcon } from "@/components/download-icon";
import { formatBytes } from "@/lib/upload-rules";
import { clipNote, playbackLabel, PREVIEW_LABEL } from "@/lib/playback-label-rules";
import { playbackMessage } from "@/lib/playback-problem-rules";
import { formatDuration } from "@/lib/waveform-rules";
import type { NewMix } from "@/lib/new-mix-rules";
import { formatGainDb, masteringStats, unmeasuredNote, type Match } from "@/lib/loudness-rules";
import { fileDetailsUnread, fileInfoRows } from "@/lib/file-info-rules";
import { STATS_HELP_PATH, statsHelpHref } from "@/lib/stats-help";
import { pickerOrder, playLabel, showsFileName } from "@/lib/version-rules";
import { FileName } from "@/components/file-name";
import { LoudnessMatchPanel } from "@/components/loudness-match-panel";
import { LiveMeter } from "@/components/live-meter";
import { CommentList } from "@/components/comment-list";
import { SignInDialog } from "@/components/sign-in-dialog";
import { useReportCommentCount } from "@/components/comments-link";
import {
  byTimeline,
  canEndAt,
  clampToDuration,
  formatCommentTime,
  formatTimecode,
  pinLabel,
  threadCount,
  postedNotice,
  postedLine,
  postedTimes,
  rangeFromDrag,
  MAX_BODY,
  MAX_NAME,
  type Commenter,
  type CommentRow,
  type CommentTimes,
} from "@/lib/comment-rules";
import { authorKey, type Avatar } from "@/lib/avatar-rules";
import { postComment } from "@/app/comment-actions";
import { makeCurrent as saveCurrent } from "@/app/version-actions";
import { useOpenManageVersions } from "@/components/manage-versions-context";
import type { DeckMedia } from "@/components/decoded-media";

export type Version = {
  id: string;
  version_number: number;
  position: number;
  /** What everyone sees (#131). */
  name: string;
  /** The studio only (#131): left out of the client's page. */
  original_filename?: string;
  /** The studio only (#103): this version is the delivery render of that one, tagged "Delivery render" in the picker. */
  delivers_for_version_id?: string | null;
  /** The studio only (#454): who played it, for the picker. */
  played?: string;
  size_bytes: number;
  duration_ms: number | null;
  peaks: number[] | null;
  /** Per-slice loudness (LUFS), drawn instead of peaks when present (#65). */
  loudness: number[] | null;
  /** The version's loudness and sample peak (#114): everyone's Stats panel (#190) and match panel (#310). */
  integrated_lufs?: number | null;
  sample_peak_dbfs?: number | null;
  /** Mastering stats (#190, ADR 0010): null when too short, silent, or uploaded before #190. */
  short_term_max_lufs?: number | null;
  loudness_range_lu?: number | null;
  true_peak_dbtp?: number | null;
  dr?: number | null;
  /** The stored type and, for an AIFF, its copy's kind (#305): the what's-playing tag (#227). */
  mime_type: string;
  playback_kind?: string | null;
  /** An AIFF's own format (#227), named in the 24-bit preview's tooltip and the clip note. */
  source_sample_format?: string | null;
  source_bits?: number | null;
  /** File info (#505, ADR 0010): the file's own sample rate, channels and, for MP3/AAC/M4A, average bit rate. */
  sample_rate?: number | null;
  channels?: number | null;
  bit_rate_kbps?: number | null;
  /** Samples clipped making a 24-bit preview (#305): only sent for the studio's own project page. */
  playback_clipped_samples?: number | null;
  created_at: string;
  /** Loudness-matched playback gain (#91), from matchGains on the server. Null on every version when matching doesn't apply. */
  gain_db?: number | null;
  /** A client on a Preview project (#427): this version plays its 192 kbit/s preview (or nothing until it's made). */
  client_preview?: boolean;
};

/** Moves an element's playhead (outside the component: React treats what it renders from as read-only). */
function setTime(el: DeckMedia, seconds: number) {
  el.currentTime = seconds;
}

/** The track named in the page's URL; null on a page opened without one. */
const trackParam = () => new URLSearchParams(window.location.search).get("track");

/**
 * Puts `?v=N` in the URL without telling Next.js (#878): the browser's own `replaceState`, not the one Next patches onto
 * `window.history`. After the patched one, Next's next refresh doesn't match the page it has and is fetched twice, and
 * two refreshes close together (two uploads finishing) load the whole page: playback stops and a draft is lost.
 * Seen in Next 16.4.6.
 */
function writeVersionParam(versionNumber: number) {
  const params = new URLSearchParams(window.location.search);
  params.set("v", String(versionNumber));
  replaceQuery(params);
}

/** An upload opens its track on the new version: forgets the picked one, and drops its `?v=N` from the URL. */
export function dropPickedVersion() {
  setPickedVersion(null);
  const params = new URLSearchParams(window.location.search);
  params.delete("v");
  replaceQuery(params);
}

function replaceQuery(params: URLSearchParams) {
  History.prototype.replaceState.call(window.history, window.history.state, "", `?${params}`);
}

/**
 * The version to open on when it isn't the server's (#878), which renders the one Next.js knows of: the picked one, when
 * deleting the newest version re-mounts the player; or the URL's, when Back returns to a page Next.js kept. A track
 * opened from another one still has that one's URL while it renders, so the URL counts only when it names this track.
 */
function openingVersion(trackId: string, versions: Version[]) {
  if (typeof window === "undefined") return null;
  const p = getPickedVersion();
  const picked = p?.trackId === trackId && versions.find((v) => v.id === p.versionId);
  if (picked) return picked;
  if (trackParam() !== trackId) return null;
  const n = new URLSearchParams(window.location.search).get("v");
  return versions.find((v) => String(v.version_number) === n) ?? null;
}

/** Per browser (#91): only "off" is stored; anything else, or no storage at all, means on. */
const MATCH_KEY = "mixdown.matchLoudness";
const matchListeners = new Set<() => void>();
function readMatch() {
  try {
    return localStorage.getItem(MATCH_KEY) !== "off";
  } catch {
    return true;
  }
}
function writeMatch(on: boolean) {
  try {
    localStorage.setItem(MATCH_KEY, on ? "on" : "off");
  } catch {}
  // Storage can be blocked: the in-memory value still flips for this page view.
  memoryMatch = on;
  matchListeners.forEach((l) => l());
}
let memoryMatch: boolean | null = null;
function readMatchSnapshot() {
  return memoryMatch ?? readMatch();
}
function subscribeMatch(onChange: () => void) {
  matchListeners.add(onChange);
  // Another tab flipping it (the "storage" event only fires in other tabs).
  const onStorage = (e: StorageEvent) => {
    if (e.key === MATCH_KEY) {
      memoryMatch = null;
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    matchListeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The player as a drop target (#769): its `data-file-drop` value, and the edge it shows while files are over it. */
export type VersionDrop = { target: string; edge: React.ReactNode };

type Props = {
  trackId: string;
  /** All the track's versions, each with its peaks, so switching needs no round trip but the audio URL (#87). */
  versions: Version[];
  /** The version to open on (from `?v=N`, else the current one). */
  initialVersionId: string;
  /** The track's current version (#90): tagged in the picker, and what the client's link opens on. */
  currentVersionId: string;
  /**
   * The studio's project page (#246): "Make vN current" (#90), and Resolve and Delete on every comment (ADR 0013).
   * Clients only see the tag, and actions on their own comments. The database enforces both.
   */
  canSetCurrent: boolean;
  /** Every version's comments, by version id. */
  comments: Record<string, CommentRow[]>;
  /** Every commenter's letters and colour in the project (#741), by `authorKey`. */
  avatars: Record<string, Avatar>;
  /** Who posts: an engineer (profile name) or a client (the name from their last comment). */
  commenter: Commenter;
  /** "primary" where commenting is the view's main action (the client's listen page). */
  postVariant: "primary" | "secondary";
  /**
   * The client's link has comments and reviews off (#230, mockup 230-client-off; #639): the composer becomes one line
   * saying so, and the client's own comments are read only. Earlier comments and their pins stay. Never for the studio.
   */
  commentsOff?: boolean;
  /** The client's Preview line says the files wait on payment, not on a release (#583): released, Require payment unpaid. */
  previewUntilPaid?: boolean;
  /** Shown between the player and the comments: the track sheet on a project page (#20, #246). */
  between?: React.ReactNode;
  /** The client's verdict on the open track (#624, mockup B2): under the transport, above the comment box. */
  verdict?: React.ReactNode;
  /** The open track's new mix for a returning client (#927): the comments the studio answered lead the list. */
  newMix?: NewMix;
  /** Studio only (#246): a single's Upload and ⋯ menu, at the end of the player's top row. */
  actions?: React.ReactNode;
  /** Studio only (#769): files dropped on the player, not on the comments beside it. */
  versionDrop?: VersionDrop;
  /** Studio only (#91): version numbers without a usable measurement, which keep loudness matching off. */
  unmeasured?: { unmeasured: number[]; silent: number[] };
  /** What loudness matching does here (#310), from matchGains on the server: the readout's panel. Null when it doesn't apply. */
  match?: Match | null;
  /** Where the playhead starts (`?t=` seconds, from a time in a change request), once the audio can seek. */
  startMs?: number | null;
  /** For the lock screen (#105, Media Session): the track's title, the project's artist (or title) and the project. */
  nowPlaying: { title: string; artist: string; album: string };
  /** An album's Previous / Next track (#105); undefined on a single, which has none. */
  tracks?: { prev: TrackLink | null; next: TrackLink | null };
  /** Download of the current version is offered (#92); false for a client on Listen only or Preview (#427). */
  downloads?: boolean;
  /** The studio's name, for the Preview line (#427); null until it has one. */
  studio?: string | null;
  /** The client's page (#1008): a guest can sign in from the name field. `guest` is false once they have an account. */
  signIn?: { guest: boolean; captchaKey: string | null };
};

/** The playhead, for what's rendered `between` (the review sheet's "Add 1:21" in a track note). */
export const PlayheadContext = createContext<{ now: () => number } | null>(null);

/** The version on screen, for what's rendered as `verdict` (#624): a verdict is on the current version, so a reason
 * comment must be too. `show` puts another version on screen, as the picker does. */
export const PlayerVersionContext = createContext<{ versionId: string; show: (id: string) => void } | null>(null);

/**
 * The player plus timestamped comments (#46), for one version of the track at a time (#87).
 *
 * Picking another version keeps this component and the composer's draft: the waveform and the comments change at
 * once, and the audio cross-fades to that version's own element once it's ready at the same time, without a gap
 * (PlaybackDeck, #159). The playhead and play/pause carry over, the URL's `?v=N` follows (replaceState: Back leaves the page, it doesn't step through
 * versions), and an open draft posts to the version on screen when it's sent.
 * The draft's time follows these rules (Ryan, 2026-11-21):
 * - Focusing the empty composer starts a draft at the playhead (the time at that moment, even mid-playback).
 * - Playback never moves the draft's time; only a seek does (waveform, the transport, a comment's
 *   timecode), and a seek also re-adds a time the commenter had cleared.
 * - The pill's × clears the time: the comment is then on the whole mix.
 * Range comments (#139, design in docs/specs/539-client-review-flow section 2):
 * - A drag on the waveform (either way) makes the draft a range, or a point at its start under 1 s, and opens it.
 * - "+ End at {playhead}" turns a point draft into a range ending at the playhead (touch and keyboard).
 * - A seek leaves a range alone (it was marked on purpose); only × clears it. A point still follows seeks.
 * Loop (#548) plays the marked range over and over: the draft's, or one marked without a draft (a posted comment's loop
 * control; a drag with comments off). It's page state, gone on reload:
 * - Marking another range keeps Loop on, on the new one. A seek outside the range, or a version it doesn't fit, turns it off.
 * - Looping never moves an open draft's time. A draft started while looping takes the looped range.
 * - Posting keeps the loop going. × and Cancel drop the draft's range, and Loop with it; Escape clears any range.
 */
export function VersionReview({
  trackId,
  versions,
  initialVersionId,
  currentVersionId,
  canSetCurrent,
  comments: initial,
  avatars,
  commenter,
  postVariant,
  commentsOff = false,
  previewUntilPaid = false,
  between,
  verdict,
  newMix,
  actions,
  versionDrop,
  unmeasured,
  match,
  startMs,
  nowPlaying,
  tracks,
  downloads = true,
  studio = null,
  signIn,
}: Props) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const signInRef = useRef<{ open: () => void }>(null);
  // Back to the comment that was being written (#1008).
  const focusText = useCallback(() => textRef.current?.focus({ preventScroll: true }), []);
  // The page's deck (#159, #432): it outlives this player, which a new track or a new upload re-mounts.
  const player = useProjectPlayer();
  const { deck, snapshot, unmatched, tap } = player;
  const [opened] = useState(() => openingVersion(trackId, versions));
  const [versionId, setVersionId] = useState(opened?.id ?? initialVersionId);
  const version = versions.find((v) => v.id === versionId) ?? versions[0];
  // What was on screen just before this one (#651): where A/B goes back to. Nothing is stored; a page view starts fresh.
  const [lastHeardId, setLastHeardId] = useState<string | null>(null);
  const abId = abTarget(pickerOrder(versions).map((v) => v.id), version.id, lastHeardId);
  const ab = versions.find((v) => v.id === abId) ?? null;
  const label = playLabel(version);
  // Not the server's version: the page's player starts this one (its effect runs after this).
  const [serverOpened] = useState(initialVersionId);
  useEffect(() => {
    if (opened && opened.id !== serverOpened)
      setPickedVersion({ trackId, versionId: opened.id, durationMs: opened.duration_ms, trackParam: trackParam() });
  }, [opened, serverOpened, trackId]);
  // The version on screen plays: switched to within this track (#159). Another track's is the page's to start (#432).
  useEffect(() => {
    deck?.switchTo(trackId, version.id);
  }, [deck, trackId, version.id]);
  // The audible element: null only before hydration. Between picking a version and its audio loading, it's still the
  // previous version's, playing on.
  const audio = snapshot?.audio ?? null;
  const audioRef = useRef<DeckMedia | null>(null);
  // Play / Pause and the lock screen follow the audible element (#105). Only the play state: the time is read by the
  // leaves that show it, so this card doesn't re-render as the audio plays.
  const isPlaying = usePlaying(audio);
  useEffect(() => {
    audioRef.current = audio;
    audio?.setAttribute("aria-label", label);
  }, [audio, label]);
  const loaded = snapshot?.loaded ?? initialVersionId;
  // The version on screen can't play (#38): a failed first load, signing request or switch, a missing file, or a format
  // this browser can't decode. Its message shows in the player; comments still work.
  const problem = snapshot?.problem?.versionId === version.id ? snapshot.problem.kind : null;
  const message = problem
    ? playbackMessage(problem, { versionNumber: version.version_number, mimeType: version.mime_type, studio: canSetCurrent })
    : null;
  // Posting waits while a switch is on its way (a draft's time is the audible version's), but not on a version that
  // can't play: nothing is on its way, and its comments are still open.
  const switching = loaded !== version.id && !problem;
  // Loudness matching (#91): on by default where it applies, remembered per browser. Each version's element plays at
  // its own gain, so a switch changes level only when the new audio starts.
  const matchApplies = versions.length > 1 && versions.every((v) => typeof v.gain_db === "number");
  const matchOn = useSyncExternalStore(subscribeMatch, readMatchSnapshot, () => true);
  // The gain of what's audible: during a switch the old version keeps playing (and the switch shows its gain).
  const playingGain = versions.find((v) => v.id === loaded)?.gain_db ?? 0;
  const gains = useMemo(
    () => (matchApplies ? Object.fromEntries(versions.map((v) => [v.id, matchOn ? (v.gain_db ?? 0) : 0])) : null),
    [matchApplies, matchOn, versions],
  );
  const { setGains, setHolding } = player;
  useEffect(() => setGains(gains), [setGains, gains]);
  // The browser hasn't let the audio through the gain yet (no tap on the player): say what's heard, not the gain.
  const readout = matchOn && !unmatched ? formatGainDb(playingGain) : "real level";
  const note = unmeasured ? unmeasuredNote(unmeasured) : null;
  // What's playing (#227): the picked version's tag, beside its version line, and the studio's clip note.
  const playing = version.client_preview ? PREVIEW_LABEL : playbackLabel(version);
  const clipped = clipNote(version);
  // The file name, studio only (the client's page has none), when the version's name doesn't say it already (#405).
  const showFile = showsFileName(version.original_filename, version.name, version.version_number);
  // The server's comments: each change is a Server Action that refreshes the page (ADR 0022), so new props bring it.
  const byVersion = useMemo(
    () => Object.fromEntries(Object.entries(initial).map(([id, cs]) => [id, cs.toSorted(byTimeline)])),
    [initial],
  );
  const allComments = byVersion[version.id] ?? [];
  // The "N comments ↓" link above the player (#471): the This version count, resolved comments included, threads only (#266).
  useReportCommentCount(threadCount(allComments));
  // "Show resolved" (#115): on by default; off hides resolved comments (in This version and All versions, #102) and
  // their pins for this page view.
  const [showResolved, setShowResolved] = useState(true);
  // The pins: the player's version's comments only, whichever view the list shows (#102).
  const comments = showResolved ? allComments : allComments.filter((c) => c.resolved_at === null);
  const viewer = { id: commenter.id, moderator: canSetCurrent, closed: commentsOff };
  const [drafting, setDrafting] = useState(false);
  // The draft's time: a start (null = the whole mix) and, for a range (#139), an end.
  const [held, setHeld] = useState<CommentTimes>({ atMs: null, endMs: null });
  // "Play to where it ends…" shows once "+ End at" is tapped too close to the start, not before (#701 C7).
  const [endAtHint, setEndAtHint] = useState(false);
  // Loop (#548): on or off, and a range marked without a draft, which comes before the draft's own.
  const [looping, setLooping] = useState(false);
  const [marked, setMarked] = useState<LoopRange | null>(null);
  useEffect(() => {
    player.setEvents({
      // An open draft keeps its time, but not past the end of a shorter version (PR #140 review). Only once the
      // switch has worked: a failed one goes back to where the listener was.
      onSwitched(id) {
        const end = versions.find((v) => v.id === id)?.duration_ms;
        if (typeof end === "number") setHeld((h) => postedTimes(h.atMs, h.endMs, end));
        if (range && !fitsVersion(range, end ?? null)) clearLoop();
      },
    });
  });
  // A version that can't play after a switch (#38): the audible element is still the old version's, so a time taken
  // from it can be past this version's end. Clamp it, as a switch that works does (onSwitched).
  const stranded = problem !== null && loaded !== version.id;
  const draft = stranded && typeof version.duration_ms === "number" ? postedTimes(held.atMs, held.endMs, version.duration_ms) : held;
  const draftAt = draft.atMs;
  const draftRange = drafting && draft.atMs !== null && draft.endMs !== null ? { atMs: draft.atMs, endMs: draft.endMs } : null;
  const range = marked ?? draftRange;
  const loopOn = looping && range !== null;
  const { jump, jumping } = useLoop(audio, loopOn ? range : null, stopLoop);
  const [body, setBody] = useState("");
  // A comment being written (#432, spike #609 mockup B): text in the draft, or its box focused. Play stops at the end of
  // the track instead of playing on, so the page never moves away from the draft.
  const bodyRef = useRef(body);
  useEffect(() => {
    bodyRef.current = body;
  }, [body]);
  // Stopped at the end for a comment: Play goes on with the next track, but not over unsent text, which a new track's
  // page would drop. With text, Play replays this track (RG, 2026-12-14).
  const goesOn = player.held !== null && body.trim() === "";
  // A loop holds play in the track too: a range at its very end mustn't join the next one.
  const loopOnRef = useRef(loopOn);
  useEffect(() => {
    loopOnRef.current = loopOn;
    deck?.holdChanged();
  }, [deck, loopOn]);
  useEffect(() => {
    setHolding(() => loopOnRef.current || bodyRef.current.trim() !== "" || (textRef.current !== null && document.activeElement === textRef.current));
    return () => setHolding(() => false);
  }, [setHolding]);
  // One name per reviewer, set once (#634): the field shows only until a name is saved (here or by Submit review, which
  // arrives as a new commenter.name after refresh()); after that it's "Posting as …" and can't change.
  const [typedName, setTypedName] = useState("");
  const name = commenter.name || typedName;
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [pillHot, setPillHot] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState("");
  // Where the last comment went, said under the box until the next draft (#624, finding 2 of #539).
  const [postedAt, setPostedAt] = useState<{ atMs: number | null; endMs: number | null } | null>(null);
  const [pending, start] = useTransition();
  const openManageVersions = useOpenManageVersions();
  const [currentError, setCurrentError] = useState<string | null>(null);
  const current = versions.find((v) => v.id === currentVersionId) ?? null;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [settingCurrent, startSettingCurrent] = useTransition();
  const ids = { text: useId(), name: useId(), hint: useId() };

  const playheadMs = () => Math.floor((audioRef.current?.currentTime ?? 0) * 1000);
  const playhead = useMemo(() => ({ now: () => Math.floor((audioRef.current?.currentTime ?? 0) * 1000) }), []);

  // `?t=`: move the playhead there once, as soon as the audio knows its length. It never starts playback.
  // The first element only: hydration hands it over once.
  const startAudio = useRef<DeckMedia | null>(null);
  useEffect(() => {
    if (!audio || !startMs || startAudio.current) return;
    startAudio.current = audio;
    const go = () => setTime(audio, startMs / 1000);
    if (audio.readyState >= 1) go();
    else {
      audio.addEventListener("loadedmetadata", go, { once: true });
      return () => audio.removeEventListener("loadedmetadata", go);
    }
  }, [audio, startMs]);

  // Any seek while a draft is open moves the draft to the new time. Playback alone fires no "seeking".
  const draftingRef = useRef(drafting);
  useEffect(() => {
    draftingRef.current = drafting;
  }, [drafting]);
  useEffect(() => {
    if (!audio || !deck) return;
    // Putting the position back after a URL swap isn't the listener's seek. A switched-in element (#159) is lined up
    // before it's audible, so only the audible one's seeks count.
    // A range stays as marked (#139): only a point follows the seek.
    const onSeeking = () =>
      draftingRef.current &&
      !deck.restoring &&
      !jumping() &&
      setHeld((h) => (h.endMs !== null ? h : { atMs: Math.floor(audio.currentTime * 1000), endMs: null }));
    audio.addEventListener("seeking", onSeeking);
    return () => audio.removeEventListener("seeking", onSeeking);
  }, [audio, deck, jumping]);

  /** Turns Loop off. The range stays marked; the draft's, if it has one, is the one shown again. */
  function stopLoop() {
    setLooping(false);
    if (draftRange) setMarked(null);
  }

  /** Turns Loop off and forgets a range marked without a draft. */
  function clearLoop() {
    setLooping(false);
    setMarked(null);
  }

  /** Into the range before looping it: playback from outside would run on, or reach it only later. */
  function enter(r: LoopRange) {
    if (outsideRange(r, playheadMs())) jump(r.atMs);
  }

  function toggleLoop() {
    if (!range) return;
    if (loopOn) return stopLoop();
    setLooping(true);
    enter(range);
  }

  /** A range comment's loop control (#548): its range, from its start. Like its timecode, it never starts playback. */
  function loopFor(c: CommentRow) {
    if (c.at_ms === null || c.end_ms === null || c.deleted_at !== null || problem) return null;
    const r = { atMs: c.at_ms, endMs: c.end_ms };
    if (!fitsVersion(r, version.duration_ms)) return null;
    const on = loopOn && range.atMs === r.atMs && range.endMs === r.endMs;
    return {
      on,
      onToggle() {
        if (on) return stopLoop();
        setActiveId(c.id);
        setMarked(r);
        setLooping(true);
        jump(r.atMs);
      },
    };
  }

  // Escape clears the range wherever focus is, except in a text field (the composer has its own) and while a menu,
  // popover, tooltip or dialog is open: that Escape is theirs.
  const onEscape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || pending) return;
    if (e.target instanceof Element && e.target.closest("textarea, select, input:not([type=range])")) return;
    if (document.querySelector("dialog[open], [role=dialog], [role=menu], [role=listbox], [role=tooltip]:not([hidden])")) return;
    clearLoop();
    if (!draftRange) return;
    // The draft goes with its range, as Escape in the composer does, unless there's text to lose: that stays, on the whole mix.
    if (body.trim() === "") reset();
    else setHeld({ atMs: null, endMs: null });
  });
  const hasRange = range !== null;
  useEffect(() => {
    if (!hasRange) return;
    const onKeyDown = (e: KeyboardEvent) => onEscape(e);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hasRange]);

  function startDraft() {
    if (draftingRef.current) return;
    draftingRef.current = true;
    setDrafting(true);
    // Writing about what's looping: the draft is on that range (#548). Otherwise it starts at the playhead.
    setHeld(loopOn ? range : { atMs: playheadMs(), endMs: null });
    setMarked(null);
  }

  /**
   * A drag on the waveform (#139): the draft becomes that range (or a point at its start, under 1 s), opening the
   * composer if it was closed. With a mouse the text box takes focus; on touch it doesn't, so the keyboard doesn't
   * jump up over the waveform mid-gesture. With comments off it only marks the range, to loop (#548).
   */
  function dragRange(aMs: number, bMs: number, pointerType: string) {
    const { atMs, endMs } = rangeFromDrag(aMs, bMs, version.duration_ms);
    const r = endMs === null ? null : { atMs, endMs };
    if (!r) setLooping(false);
    else if (loopOn) enter(r);
    if (commentsOff) {
      setMarked(r);
      if (!r) seek(atMs); // too short for a range: a click
      return;
    }
    draftingRef.current = true;
    setDrafting(true);
    setHeld({ atMs, endMs });
    setMarked(null);
    setPillHot(false);
    if (pointerType !== "touch") textRef.current?.focus({ preventScroll: true });
  }

  /** "+ End at {playhead}" (#139 R2): the draft's end is the playhead, clamped to the end of the mix. */
  function endAtPlayhead() {
    const end = playheadMs();
    // Too close to the start: say how it works instead (#701 C7), keeping focus on the button.
    if (!canEndAt(held.atMs, end, version.duration_ms)) return setEndAtHint(true);
    setEndAtHint(false);
    setHeld((h) => ({ atMs: h.atMs, endMs: clampToDuration(end, version.duration_ms) }));
    setMarked(null);
    textRef.current?.focus({ preventScroll: true });
  }

  function reset() {
    draftingRef.current = false;
    setDrafting(false);
    setHeld({ atMs: null, endMs: null });
    setBody("");
    setPillHot(false);
    setError(null);
    setNameError(null);
    setEndAtHint(false);
  }

  /** Moves the playhead without starting playback (only the play button plays). */
  function seek(ms: number) {
    const audio = audioRef.current;
    if (audio) audio.currentTime = ms / 1000;
  }

  /**
   * Selects a comment and seeks the version in the player to its time. A comment from another version (#102) past this
   * version's end isn't sought: the playhead would land on the end, and move an open draft there too.
   */
  function select(c: CommentRow) {
    setActiveId(c.id);
    if (c.at_ms !== null && (version.duration_ms === null || c.at_ms <= version.duration_ms)) seek(c.at_ms);
  }

  /** Puts a version on screen and in the URL. */
  function showVersion(id: string) {
    const next = versions.find((v) => v.id === id);
    if (!next) return;
    if (id !== version.id) setLastHeardId(version.id);
    setVersionId(id);
    setActiveId(null);
    setPickedVersion({ trackId, versionId: id, durationMs: next.duration_ms, trackParam: trackParam() });
    writeVersionParam(next.version_number);
  }

  // A page refresh puts back the URL Next.js knows, without the picked version (see `writeVersionParam`). New `versions`
  // are the refresh's answer: write it again, unless the page has moved on to another track. If the picked version was
  // deleted, the one on screen instead of it takes its place.
  useEffect(() => {
    const p = getPickedVersion();
    if (p?.trackId !== trackId || p.trackParam !== trackParam()) return;
    if (p.versionId !== version.id) setPickedVersion({ ...p, versionId: version.id, durationMs: version.duration_ms });
    writeVersionParam(version.version_number);
  }, [versions, version, trackId]);

  function switchTo(id: string) {
    setCurrentError(null);
    setDownloadError(null);
    showVersion(id);
  }

  /**
   * Makes the version on screen the track's current one (#90): a Server Action that refreshes the page (ADR 0022), so
   * the player, the track sheet and Manage versions all show it from the server's props.
   */
  function makeCurrent() {
    const versionId = version.id;
    startSettingCurrent(async () => {
      setCurrentError(null);
      const r = await saveCurrent({ trackId, versionId }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
      if (!r.ok) setCurrentError(r.error);
    });
  }

  /**
   * Saves the current version's original (#92): the route signs a short-lived URL that downloads it under its original
   * name, and the page opens it. A fetch first, so a refusal (a newer version made current meanwhile, a revoked link)
   * shows here instead of opening a page of JSON.
   */
  async function download() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch(`/api/versions/${version.id}/download`, { cache: "no-store" });
      const r = (await res.json()) as { url: string } | { error: string };
      if ("url" in r) window.location.assign(r.url);
      else setDownloadError(r.error);
    } catch {
      setDownloadError("Couldn't reach the server. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  function post() {
    if (pending || switching) return;
    if (name.trim() === "") {
      setNameError("Enter your name to post.");
      nameRef.current?.focus();
      return;
    }
    // The version on screen when Post is pressed, even if the listener switches while it's sending.
    const onVersion = version.id;
    // Emptied first, so a second comment at the same time still changes the status line and is announced. Outside the
    // transition: an update inside an async action only commits when the action ends, after the new text.
    setPosted("");
    start(async () => {
      setError(null);
      try {
        // A Server Action that refreshes the page (ADR 0022): the new comment arrives in the server's props, and the
        // playing <audio> carries on through the re-render (#393).
        // Every time clamped to the stored duration, then the 1 s rule (ADR 0013): the database refuses nothing we send.
        const times = postedTimes(draft.atMs, draft.endMs, versions.find((v) => v.id === onVersion)?.duration_ms ?? null);
        const r = await postComment({ trackId, versionId: onVersion, ...times, body, authorName: name });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        setActiveId(r.comment.id);
        // Still looping: the range stays marked without its draft, so the loop goes on.
        const { at_ms, end_ms } = r.comment;
        if (loopOnRef.current && at_ms !== null && end_ms !== null) setMarked((m) => m ?? { atMs: at_ms, endMs: end_ms });
        reset();
        setPosted(postedNotice(r.comment.at_ms, r.comment.end_ms));
        setPostedAt({ atMs: r.comment.at_ms, endMs: r.comment.end_ms });
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function removeComment(id: string) {
    setActiveId((a) => (a === id ? null : a));
  }

  const markers = comments.flatMap((c) =>
    c.at_ms === null
      ? []
      : [
          {
            id: c.id,
            atMs: c.at_ms,
            endMs: c.end_ms,
            label: pinLabel(c),
            avatar: c.deleted_at === null ? avatars[authorKey(c)] : undefined,
            resolved: c.resolved_at !== null,
          },
        ],
  );

  const matchControl = matchApplies && (
              // The switch, then its readout: a button that opens the match panel (#310 A). Two buttons side by side,
              // since a button can't hold another. Beside the transport since #105 (mockup 105-b), 36 px tall.
              <div className="flex items-center gap-1.5">
                <Switch checked={matchOn} onCheckedChange={writeMatch} data-testid="match-loudness" aria-label="Match loudness" className="h-control">
                  {/* "Match" on a phone (mockup 310-a-phone), so the readout fits beside it. */}
                  <span>
                    Match<span className="max-sm:hidden"> loudness</span>
                  </span>
                </Switch>
                {match ? (
                  <Popover
                    label="Loudness match"
                    data-testid="match-readout"
                    aria-label={`${readout}, loudness match details`}
                    // The ring and the ⓘ mark it as something to press (#310 A).
                    triggerClassName={cx(
                      "inline-flex h-control items-center gap-1 rounded-control px-2 font-mono max-sm:px-1 text-xs font-medium ring-1 ring-line-active ring-inset hover:bg-surface-raised aria-expanded:bg-surface-raised",
                      matchOn && !unmatched ? "text-accent-text" : "text-subtle",
                    )}
                    panelClassName="w-[25rem]"
                    trigger={
                      <>
                        {/* One width for every version's label (#311), "real level" the longest, so the transport row never
                            changes with the version. */}
                        <span className="text-left max-sm:inline-block max-sm:w-[10ch]">{readout}</span>
                        <InfoIcon />
                      </>
                    }
                  >
                    <LoudnessMatchPanel match={match} versions={versions} playingId={loaded} off={!matchOn || unmatched} />
                  </Popover>
                ) : (
                  <span className={cx("font-mono max-sm:inline-block max-sm:w-[10ch] text-xs font-medium", matchOn && !unmatched ? "text-accent-text" : "text-subtle")}>
                    {readout}
                  </span>
                )}
              </div>
            );
  return (
    // Two panes from xl (#471, spike #399 A): the player and what's `between` (the track sheet) on the left, the Comments
    // card on the right, sticky and scrolling on its own. Below xl one column in source order: player, sheet, comments.
    <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start" data-testid="panes">
      <div className="flex min-w-0 flex-col gap-6">
        <Card aria-label="Mix" data-version-id={version.id} data-ab-scope data-file-drop={versionDrop?.target} className={cx(versionDrop && "relative")}>
          {versionDrop?.edge}
          <MediaSession
            audio={audio}
            playing={isPlaying}
            durationMs={version.duration_ms}
            {...nowPlaying}
            tracks={tracks}
            // The lock screen's Next starts the next track at once (#432); its Play after a stop for a comment goes on.
            onNext={tracks?.next ? player.playOn : undefined}
            onPlay={goesOn ? player.playOn : undefined}
          />
          {/* The head (#226 B, #405): the version once, in the picker or, with one version, as this label, so there's no
              blank row; then Download (or Make current, or the client's way to the current version) and a single's Upload
              and ⋯ (#246). Always the height of a button (#311), so switching versions doesn't move the player. */}
          <div className="flex min-h-control flex-wrap items-center gap-x-2 gap-y-3">
            {versions.length > 1 ? (
              // The picker, then A/B (#651) naming where it flips to. On a phone neither shrinks past its number, tag
              // and icons; at 320 px the row's other buttons wrap under them rather than the A/B button covering the picker.
              <div className="mr-auto flex items-center gap-2 max-sm:flex-1 sm:min-w-0">
                <div className="max-sm:flex-1 sm:min-w-0">
                  <VersionSwitcher
                    versions={versions}
                    value={version.id}
                    currentId={currentVersionId}
                    onChange={switchTo}
                    onManage={canSetCurrent && openManageVersions ? () => openManageVersions(trackId) : undefined}
                  />
                </div>
                {ab && <AbButton targetNumber={ab.version_number} onFlip={() => switchTo(ab.id)} />}
              </div>
            ) : (
              <p className="mr-auto flex min-w-0 flex-1 items-baseline gap-2" data-testid="version-label">
                <span className="font-mono text-sm font-medium text-accent-text">v{version.version_number}</span>
                <span className="truncate font-medium">{version.name}</span>
              </p>
            )}
            <div className="flex shrink-0 items-center gap-2">
              {/* Download (#92 A): the original of the current version. An icon button on a phone (mockup 226-B), named
                  "Download" all the same. On an older version a client gets a line that switches to the current one
                  instead; the studio has Make current there. */}
              {version.id === currentVersionId ? (
                downloads && (
                <Button
                  size="sm"
                  onClick={download}
                  busy={downloading}
                  className="max-sm:w-control max-sm:px-0"
                  data-testid="download"
                >
                  <DownloadIcon />
                  <span className="max-sm:sr-only">Download</span>
                </Button>
                )
              ) : (
                !canSetCurrent &&
                downloads &&
                current && (
                  // "Download v3" on a phone, where the row is narrow.
                  <p className="text-sm text-subtle" data-testid="download-current">
                    Download <span className="max-sm:hidden">the </span>
                    <Button variant="subtle-link" onClick={() => switchTo(current.id)}>
                      {/* One flex item, so the button's gap doesn't split the words. */}
                      <span>
                        <span className="max-sm:hidden">current version (</span>v{current.version_number}
                        <span className="max-sm:hidden">)</span>
                      </span>
                    </Button>
                  </p>
                )
              )}
              {canSetCurrent && version.id !== currentVersionId && (
                <Button size="sm" onClick={makeCurrent} busy={settingCurrent}>
                  {/* The version number is in the picker: a phone keeps the room for it. No aria-label, so the name is
                      what's shown ("Make current" on a phone; WCAG 2.5.3 Label in Name). */}
                  <span>
                    Make <span className="max-sm:hidden">v{version.version_number} </span>current
                  </span>
                </Button>
              )}
            </div>
            {actions}
          </div>
          {/* One details line (#405): the file name (studio only, and only when the version's name isn't it already), the
              length, the size and the what's-playing tag (#227), then Stats (#226 B, everyone's since #190). On a phone the file name
              has a line of its own, cut in the middle when it's long, so its end and extension stay. */}
          <div className="-mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-subtle" data-testid="version-details">
            {showFile && <FileName name={version.original_filename!} className="text-xs max-sm:basis-full" data-testid="version-file" />}
            {showFile && <Dot className="max-sm:hidden" />}
            {version.duration_ms !== null && (
              <>
                <span>{formatDuration(version.duration_ms)}</span>
                <Dot />
              </>
            )}
            <span>{formatBytes(version.size_bytes)}</span>
            {playing && (
              <Tooltip
                title={playing.title}
                text={playing.text}
                data-testid="playback-tag"
                // Lossless and 24-bit preview in the stronger text; a codec stays quiet (#227 A).
                className={tagClasses("neutral", playing.strong ? "text-foreground" : "text-subtle ring-line")}
              >
                {playing.tag}
              </Tooltip>
            )}
            {/* The version's mastering stats (#190): the same panel and words for the studio and clients (ADR 0010). */}
            <Popover
              label="This version's stats"
              data-testid="version-stats"
              align="start"
              triggerClassName="inline-flex h-6 items-center rounded-control bg-surface px-2 text-xs font-medium text-foreground ring-1 ring-line-strong ring-inset hover:bg-surface-raised aria-expanded:ring-line-active"
              panelClassName="w-[21.25rem] p-3.5"
              trigger="Stats"
            >
              <VersionStats version={version} />
            </Popover>
          </div>
          {/* A client on a Preview project (#427, mockup 427-client-preview): one line, nothing else changes. */}
          {version.client_preview && (
            <p className="border-l-2 border-accent-line pl-2.5 text-sm text-subtle" data-testid="preview-note">
              {previewUntilPaid ? (
                <>You&apos;re hearing a lower-quality preview (192 kbps) until the studio marks your payment as received.</>
              ) : (
                <>
                  You&apos;re hearing a lower-quality preview (192 kbps). Full-quality files come when {studio ?? "the studio"}{" "}
                  releases them.
                </>
              )}
            </p>
          )}
          {/* Studio only (#227): a 24-bit preview that clipped. The client sees the tag, never this. */}
          {canSetCurrent && clipped && (
            <p className="border-l-2 border-line-strong pl-2.5 text-sm text-subtle" data-testid="clip-note">
              <b className="font-medium text-foreground">Listeners hear a 24-bit preview</b> of {clipped.file}.{" "}
              <b className="font-medium text-foreground">{clipped.clipped}</b> in the preview because the mix goes above 0
              dBFS; your uploaded file is untouched. For a clean preview, export with a little headroom.
            </p>
          )}
          {note && (
            <p className="border-l-2 border-line-strong pl-2.5 text-sm text-subtle" data-testid="match-unmeasured">
              {note}
            </p>
          )}
          {currentError && <ErrorText>{currentError}</ErrorText>}
          {downloadError && <ErrorText>{downloadError}</ErrorText>}
          <WaveformPlayer
            transport={
              <Transport
                audio={audio}
                deck={deck}
                playing={isPlaying}
                durationMs={version.duration_ms}
                label={`v${version.version_number}, ${version.name}`}
                tracks={tracks}
                trailing={matchControl}
                failed={message !== null}
                onPlay={goesOn ? player.playOn : undefined}
                loop={{ on: loopOn, range: range && formatCommentTime(range.atMs, range.endMs), onToggle: toggleLoop }}
              />
            }
            // The live meter (#191): everyone's, like the Stats panel (ADR 0010).
            meter={<LiveMeter tap={tap} audio={audio} />}
            peaks={version.peaks}
            loudness={version.loudness}
            durationMs={version.duration_ms}
            audio={audio}
            markers={markers}
            draftMs={drafting ? draftAt : null}
            draftEndMs={drafting ? draft.endMs : null}
            range={range}
            draftHighlighted={pillHot}
            // A drag marks a range (#139, #548): not on a version with no stored duration (ADR 0013).
            onDragRange={version.duration_ms === null ? undefined : dragRange}
            activeMarkerId={activeId}
            onMarkerClick={(id) => {
              const c = comments.find((x) => x.id === id);
              if (c) select(c);
            }}
            problem={
              message && {
                headline: message.headline,
                detail: message.detail,
                // Secondary: Post comment stays the view's one primary (mockup 38-a).
                action: message.retry ? (
                  <Button size="sm" onClick={() => deck?.retry()} className="shrink-0">
                    Try again
                  </Button>
                ) : undefined,
              }
            }
          />

          {player.held && (
            <p className="text-sm text-subtle" data-testid="stopped-for-comment">
              Stopped at the end while you write. {goesOn ? "Play goes on" : "Once it's posted, Play goes on"} with{" "}
              <span className="text-foreground">
                {player.held.number} {player.held.title}
              </span>
              .
            </p>
          )}

          {verdict && <PlayerVersionContext value={{ versionId: version.id, show: switchTo }}>{verdict}</PlayerVersionContext>}

          {commentsOff ? (
            <p className="text-sm text-subtle" data-testid="comments-off">
              Comments and reviews are off for this link.
            </p>
          ) : (
            <form
              aria-label="New comment"
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                post();
              }}
            >
              {drafting && !commenter.name && (
                <div className="flex flex-col gap-1">
                  <label htmlFor={ids.name} className="text-sm font-medium">
                    Your name (required)
                  </label>
                  <Input
                    ref={nameRef}
                    id={ids.name}
                    value={typedName}
                    maxLength={MAX_NAME}
                    autoComplete="name"
                    aria-invalid={nameError !== null}
                    onChange={(e) => {
                      setTypedName(e.target.value);
                      setNameError(null);
                    }}
                    className="w-full max-w-xs"
                  />
                  {nameError && <ErrorText>{nameError}</ErrorText>}
                  {signIn?.guest && (
                    <p className="text-sm text-subtle">
                      Commented on another device?{" "}
                      <Button variant="link" size="sm" onClick={() => signInRef.current?.open()}>
                        Sign in
                      </Button>
                    </p>
                  )}
                </div>
              )}
              {drafting && commenter.name && (
                <p className="text-sm text-subtle">
                  Posting as <span className="font-medium text-foreground">{commenter.name}</span>
                  {commenter.kind === "engineer" && (
                    // An engineer's name is their profile's (ADR 0011): change it there, not per comment.
                    <>
                      {" · "}
                      <ButtonLink href="/profile" variant="link" size="sm">
                        Change in profile
                      </ButtonLink>
                    </>
                  )}
                </p>
              )}

              {/* On a phone the field itself is 32 px tall (#105), so a tap anywhere in the box lands in it. */}
              <div className="flex flex-col gap-1.5 rounded-control border border-line-active bg-surface p-3 focus-within:border-focus-ring max-sm:py-2">
                {drafting && (
                  <div className="flex items-center gap-2" id={ids.hint}>
                    {draftAt !== null ? (
                      // The segmented pill: time | ×. Hovering or focusing it lights up the draft pin.
                      <span
                        data-testid="draft-time"
                        className="inline-flex items-stretch rounded-marker bg-accent-surface font-mono text-xs font-medium leading-4 text-accent-text ring-1 ring-accent-line ring-inset"
                        onMouseEnter={() => setPillHot(true)}
                        onMouseLeave={() => setPillHot(false)}
                        onFocus={() => setPillHot(true)}
                        onBlur={() => setPillHot(false)}
                      >
                        <span className="px-1.5 py-0.5">
                          <span className="sr-only">Comment at </span>
                          {formatCommentTime(draftAt, draft.endMs)}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove timestamp ${formatCommentTime(draftAt, draft.endMs)}`}
                          onClick={() => {
                            setHeld({ atMs: null, endMs: null });
                            if (!marked) setLooping(false);
                            setPillHot(false);
                            textRef.current?.focus();
                          }}
                          className="cursor-pointer border-l border-accent-line px-1.5 hover:bg-accent-line/40"
                        >
                          ×
                        </button>
                      </span>
                    ) : (
                      <span data-testid="draft-time" className="text-xs text-subtle">
                        On the whole mix · seek to pin it to a time
                      </span>
                    )}
                    {draftAt !== null && draft.endMs === null && version.duration_ms !== null && (
                      <EndAtButton audio={audio} atMs={draftAt} durationMs={version.duration_ms} onClick={endAtPlayhead} />
                    )}
                  </div>
                )}
                <p aria-live="polite" className="text-xs text-subtle empty:hidden">
                  {endAtHint && drafting && draftAt !== null && draft.endMs === null && version.duration_ms !== null
                    ? "Play to where it ends, then tap. Or post it as a point."
                    : null}
                </p>
                <textarea
                  ref={textRef}
                  id={ids.text}
                  aria-label="Comment"
                  aria-describedby={drafting ? ids.hint : undefined}
                  rows={drafting ? 3 : 1}
                  maxLength={MAX_BODY}
                  placeholder="Comment at the playhead…"
                  value={body}
                  onFocus={startDraft}
                  onChange={(e) => setBody(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      post();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      clearLoop();
                      reset();
                      e.currentTarget.blur();
                    }
                  }}
                  data-composer
                  className="resize-y bg-transparent text-foreground placeholder:text-subtle max-sm:min-h-8 max-sm:py-1"
                />
              </div>

              {drafting && (
                <div className="flex items-center gap-3">
                  <Button type="submit" variant={postVariant} busy={pending} disabled={switching || body.trim() === ""}>
                    {pending ? "Posting…" : "Post comment"}
                  </Button>
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => {
                      if (!marked) setLooping(false);
                      reset();
                    }}
                    disabled={pending}
                  >
                    Cancel
                  </Button>
                  <span className="ml-auto hidden text-xs text-subtle sm:inline">⌘/Ctrl+Enter to post</span>
                </div>
              )}
              {error && <ErrorText>{error}</ErrorText>}
              {/* Seen, not read out: the status line below already announces it (#688). */}
              {postedAt && !drafting && (
                <p aria-hidden="true" className="text-sm text-subtle" data-testid="posted-line">
                  {postedLine(postedAt.atMs, postedAt.endMs)}
                  {/* One column: the list is further down the page. */}
                  <span className="xl:hidden"> It&apos;s in Comments ↓</span>
                </p>
              )}
              {/* Mounted with the composer so it's in the page before it changes; focus stays in the composer (#688). */}
              <p role="status" className="sr-only" data-testid="comment-status">
                {posted}
              </p>
            </form>
          )}
          {signIn && !commentsOff && (
            <SignInDialog ref={signInRef} canSignIn={signIn.guest} captchaKey={signIn.captchaKey} onSignedIn={focusText} />
          )}
        </Card>

        {between && <PlayheadContext value={playhead}>{between}</PlayheadContext>}
      </div>

      <CommentList
        className="xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto"
        versions={versions}
        byVersion={byVersion}
        avatars={avatars}
        playerVersionId={version.id}
        currentId={currentVersionId}
        viewer={viewer}
        trackId={trackId}
        trackTitle={nowPlaying.title}
        commenterName={commenter.name}
        showResolved={showResolved}
        onShowResolved={setShowResolved}
        activeId={activeId}
        onSelect={select}
        loopFor={loopFor}
        onDeleted={removeComment}
        newMix={newMix}
      />
    </div>
  );
}

/** The separator between the details line's parts. */
function Dot({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={className}>
      ·
    </span>
  );
}

/**
 * A link to the stats help page (#492). A new tab, so playback and the open panel aren't cut (ADR 0010, #190 mockup).
 */
function HelpLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={cx("underline decoration-line-active underline-offset-[3px] hover:text-foreground", className)}
    >
      {children}
    </a>
  );
}

/** The ↗ after "What these numbers mean": it opens in a new tab. */
function NewTabIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true" className="shrink-0">
      <path d="M4 1.5H1.5v7h7V6M6 1.5h2.5V4M8.5 1.5 4.5 5.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The Stats panel (#226 B, #190 approved mockup): eight figures in three groups, each label naming its measure, the
 * values in mono with their units. Each label links to its entry on the help page (#492), and the foot to the page.
 */
/** A row with no figure: quieter than one with a value. */
const NO_VALUE = new Set(["Not measured", "Too short", "Silent"]);

function VersionStats({ version }: { version: Version }) {
  const stats = masteringStats({
    integrated_lufs: version.integrated_lufs ?? null,
    sample_peak_dbfs: version.sample_peak_dbfs ?? null,
    true_peak_dbtp: version.true_peak_dbtp ?? null,
    short_term_max_lufs: version.short_term_max_lufs ?? null,
    loudness_range_lu: version.loudness_range_lu ?? null,
    dr: version.dr ?? null,
    duration_ms: version.duration_ms,
  });
  // The FILE group first (#505 mockup A): you check you got the right export before reading its loudness.
  const file = fileInfoRows({
    mime_type: version.mime_type,
    sample_rate: version.sample_rate ?? null,
    channels: version.channels ?? null,
    source_sample_format: version.source_sample_format ?? null,
    source_bits: version.source_bits ?? null,
    bit_rate_kbps: version.bit_rate_kbps ?? null,
  });
  const groups = [
    ...(file
      ? [{ title: "File", rows: file.map((r) => ({ key: r.key, label: r.label, measure: r.measure, value: r.value ?? "Not measured", over: false })) }]
      : []),
    ...(stats?.groups ?? []),
  ];
  // Uploaded before #190: the rows say "Not measured", and one note says why.
  const older = stats?.older ?? false;
  // Rate or channels missing: uploaded before #505, or a header the reader can't read (or an ambiguous HE-AAC one).
  const fileUnread = fileDetailsUnread(file);
  return (
    <div className="flex flex-col gap-2" data-testid="loudness-stats">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">This version</h3>
        <span className="font-mono text-xs font-medium text-accent-text">v{version.version_number}</span>
      </div>
      {groups.length > 0 && (
        <table className="w-full border-collapse text-sm">
          {groups.map((g) => (
            <tbody key={g.title} data-testid={`stats-group-${g.title.toLowerCase()}`}>
              <tr>
                <th scope="rowgroup" colSpan={2} className="pt-2 pb-1 text-left font-mono text-[11px] font-normal tracking-[0.08em] text-subtle uppercase">
                  {g.title}
                </th>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.key} className="border-t border-line" data-testid={`stat-${r.key}`}>
                  <th scope="row" className="py-1.5 text-left font-normal text-subtle">
                    <HelpLink href={statsHelpHref(r.key)} className="decoration-dotted">
                      {r.label}
                    </HelpLink>
                    {r.measure && <span className="ml-1.5 font-mono text-xs text-subtle">{r.measure}</span>}
                  </th>
                  <td className="py-1.5 pl-3 text-right whitespace-nowrap">
                    {r.over && <span className={tagClasses("danger", "mr-2")}>Over 0</span>}
                    <span className={cx("font-mono", NO_VALUE.has(r.value) ? "text-subtle" : "text-foreground")} data-testid="stat-value">
                      {r.value}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
      {stats ? (
        <>
          {older && (
            <p className="border-l-2 border-line-strong pl-2.5 text-xs text-subtle" data-testid="stats-older">
              Uploaded before these were measured. A new upload of the file measures everything.
            </p>
          )}
          {fileUnread && !older && (
            <p className="border-l-2 border-line-strong pl-2.5 text-xs text-subtle" data-testid="stats-file-unread">
              Some file details weren&apos;t read: the version was uploaded before they were, or its header doesn&apos;t say.
            </p>
          )}
          <p className="border-t border-line pt-2 text-xs text-subtle">
            {file && "Format, rate, depth and channels are read from the file\u2019s header. "}Measured from the uploaded file. PLR and PSR are worked out from true peak.
            <br />
            <HelpLink href={STATS_HELP_PATH} className="mt-1 inline-flex items-center gap-1 text-muted">
              What these numbers mean
              <NewTabIcon />
            </HelpLink>
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-foreground">Loudness not measured</p>
          <p className="text-xs text-subtle">
            This file couldn&apos;t be read in the browser when it was uploaded, so there are no loudness figures for it.{" "}
            <HelpLink href={statsHelpHref("loudness-not-measured")}>What this means</HelpLink>
          </p>
        </>
      )}
    </div>
  );
}

/** The ⓘ on the match readout (#310 A). */
function InfoIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="6" cy="6" r="5.25" stroke="currentColor" strokeWidth="1" />
      <path d="M6 5.2v3.3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="6" cy="3.5" r="0.7" fill="currentColor" />
    </svg>
  );
}

/**
 * "+ End at {playhead}" (#139 R2): the touch and keyboard way to make a range. Play on to where the stretch ends and
 * press it. Its own leaf, so only it re-renders each second as the playhead moves. Greyed out while the playhead is
 * before the start or under 1 s past it, but still tappable: a tap then shows how it works (#701 C7). The end is
 * clamped to the end of the mix.
 */
function EndAtButton({
  audio,
  atMs,
  durationMs,
  onClick,
}: {
  audio: DeckMedia | null;
  atMs: number;
  durationMs: number;
  onClick: () => void;
}) {
  const { timeMs } = useMediaTime(audio, durationMs);
  // useMediaTime counts whole seconds; the exact playhead decides at the press.
  const now = audio ? Math.floor(audio.currentTime * 1000) : timeMs;
  const end = clampToDuration(Math.max(now, timeMs), durationMs);
  return (
    <Button
      size="sm"
      data-testid="end-at"
      onClick={onClick}
      aria-disabled={!canEndAt(atMs, end, durationMs)}
      aria-label={`End the range at ${formatTimecode(end)}`}
    >
      + End at <span className="font-mono">{formatTimecode(end)}</span>
    </Button>
  );
}

