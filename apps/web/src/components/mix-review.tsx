"use client";

import { createContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Button, ButtonLink, Card, cx, ErrorText, Input, Popover, Switch, tagClasses, Tooltip } from "@/components/ui";
import { WaveformPlayer } from "@/components/waveform-player";
import { MediaSession, Transport, usePlaying, type TrackLink } from "@/components/transport";
import { usePlaybackDeck } from "@/components/use-playback-deck";
import { VersionSwitcher } from "@/components/version-switcher";
import { DownloadIcon } from "@/components/download-icon";
import { formatBytes } from "@/lib/upload-rules";
import { clipNote, playbackLabel } from "@/lib/playback-label-rules";
import { playbackMessage } from "@/lib/playback-problem-rules";
import { escapeHtml } from "@/lib/deck-rules";
import { formatDuration } from "@/lib/waveform-rules";
import { formatGainDb, formatLoudnessStats, unmeasuredNote, type Match } from "@/lib/loudness-rules";
import { LoudnessMatchPanel } from "@/components/loudness-match-panel";
import { useLoudnessMatch } from "@/components/use-loudness-match";
import { CommentList } from "@/components/comment-list";
import { postComment } from "@/app/comment-actions";
import {
  byTimeline,
  formatTimecode,
  MAX_BODY,
  MAX_NAME,
  type Commenter,
  type CommentRow,
} from "@/lib/comment-rules";

/** Fired on `window` when the studio makes a version current (#90), for the parts of the page outside the player. */
export const CURRENT_VERSION_EVENT = "mixdown:current-version";
export type CurrentVersionChange = { songId: string; versionId: string; versionNumber: number };
/**
 * Fired on `window` whenever this song's comments change here (posted, deleted, resolved, reopened), with counts per
 * version: the viewer's own (`mine`, for Request changes on the review sheet, #292) and the open ones (`open`, the
 * studio's fix list). Posting doesn't re-render the page (#72), so the sheets outside the player hear it this way.
 */
export const COMMENT_COUNTS_EVENT = "mixdown:comment-counts";
export type CommentCounts = { songId: string; mine: Record<string, number>; open: Record<string, number> };
/** Marks the comment box, so the review sheet can send the reviewer there to say what should change (#292). */
export const COMPOSER_ATTR = "data-comment-composer";
/** Opens a track's Manage versions dialog (#138) from the version picker, which sits in the player, not with the dialog. */
export const MANAGE_VERSIONS_EVENT = "mixdown:manage-versions";

export type Mix = {
  id: string;
  version_number: number;
  position: number;
  /** What everyone sees (#131). */
  name: string;
  /** The studio only (#131): left out of the client's page. */
  original_filename?: string;
  size_bytes: number;
  duration_ms: number | null;
  peaks: number[] | null;
  /** Per-slice loudness (LUFS), drawn instead of peaks when present (#65). */
  loudness: number[] | null;
  /** The version's loudness and sample peak (#114): the studio's line under the name, and everyone's match panel (#310). */
  integrated_lufs?: number | null;
  sample_peak_dbfs?: number | null;
  /** The stored type and, for an AIFF, its copy's kind (#305): the what's-playing tag (#227). */
  mime_type: string;
  playback_kind?: string | null;
  /** An AIFF's own format (#227), named in the 24-bit preview's tooltip and the clip note. */
  source_sample_format?: string | null;
  source_bits?: number | null;
  /** Samples clipped making a 24-bit preview (#305): only sent for the studio's own project page. */
  playback_clipped_samples?: number | null;
  created_at: string;
  /** Loudness-matched playback gain (#91), from matchGains on the server. Null on every version when matching doesn't apply. */
  gain_db?: number | null;
};

/** Moves an element's playhead (outside the component: React treats what it renders from as read-only). */
function setTime(el: HTMLMediaElement, seconds: number) {
  el.currentTime = seconds;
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

type Props = {
  songId: string;
  /** All the song's versions, each with its peaks, so switching needs no round trip but the audio URL (#87). */
  versions: Mix[];
  /** The version to open on (from `?v=N`, else the current one). */
  initialVersionId: string;
  /** The song's current version (#90): tagged in the picker, and what the client's link opens on. */
  currentVersionId: string;
  /**
   * The studio's project page (#246): "Make vN current" (#90), and Resolve and Delete on every comment (ADR 0013).
   * Clients only see the tag, and actions on their own comments. The database enforces both.
   */
  canSetCurrent: boolean;
  /** A signed URL for the initial version only. Other versions are signed when picked. */
  audioUrl: string;
  /** Every version's comments, by version id. */
  comments: Record<string, CommentRow[]>;
  /** Who posts: an engineer (profile name) or a client (the name from their last comment). */
  commenter: Commenter;
  /** "primary" where commenting is the view's main action (the client's listen page). */
  postVariant: "primary" | "secondary";
  /**
   * The client's link has comments off (#230, mockup 230-client-off): the composer becomes one line pointing at the
   * review note, and the client's own comments are read only. Earlier comments and their pins stay. Never for the studio.
   */
  commentsOff?: boolean;
  /** Shown between the player and the comments: the track sheet on a project page (#20, #246). */
  between?: React.ReactNode;
  /** Studio only (#246): a single's Upload and ⋯ menu, at the end of the player's top row. */
  actions?: React.ReactNode;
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
};

/** The playhead, for what's rendered `between` (the review sheet's "Add 1:21" in a track note). */
export const PlayheadContext = createContext<{ now: () => number } | null>(null);

/**
 * The player plus timestamped comments (#46), for one version of the song at a time (#87).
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
 */
export function MixReview({
  songId,
  versions,
  initialVersionId,
  currentVersionId,
  canSetCurrent,
  audioUrl,
  comments: initial,
  commenter,
  postVariant,
  commentsOff = false,
  between,
  actions,
  unmeasured,
  match,
  startMs,
  nowPlaying,
  tracks,
}: Props) {
  const slotRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Each server render signs a new audio URL. Keep the first one for this page view (a new src from a
  // re-render would reload <audio> and stop playback): the server renders that element once, as raw HTML React never
  // touches again, and the deck (#159) takes it over, re-signing in place when it expires (#72) and adding one element
  // per version picked. A new upload re-mounts this component (MixCard keys it by the latest version).
  const [versionId, setVersionId] = useState(initialVersionId);
  const mix = versions.find((v) => v.id === versionId) ?? versions[0];
  const label = `Play v${mix.version_number}, ${mix.name}`;
  const [slotHtml] = useState(
    () =>
      `<audio preload="metadata" crossorigin="anonymous" class="w-full" src="${escapeHtml(audioUrl)}" aria-label="${escapeHtml(label)}">` +
      "Your browser can&#39;t play this file.</audio>",
  );
  const { deck, snapshot } = usePlaybackDeck(slotRef, initialVersionId, mix.id, {
    // An open draft keeps its time, but not past the end of a shorter version (PR #140 review). Only once the
    // switch has worked: a failed one goes back to where the listener was.
    onSwitched(id) {
      const end = versions.find((v) => v.id === id)?.duration_ms;
      if (typeof end === "number") setDraftAt((at) => (at === null ? at : Math.min(at, end)));
    },
  });
  // The audible element: null only before hydration. Between picking a version and its audio loading, it's still the
  // previous version's, playing on.
  const audio = snapshot?.audio ?? null;
  const audioRef = useRef<HTMLAudioElement | null>(null);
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
  const problem = snapshot?.problem?.versionId === mix.id ? snapshot.problem.kind : null;
  const message = problem
    ? playbackMessage(problem, { versionNumber: mix.version_number, mimeType: mix.mime_type, studio: canSetCurrent })
    : null;
  // Posting waits while a switch is on its way (a draft's time is the audible version's), but not on a version that
  // can't play: nothing is on its way, and its comments are still open.
  const switching = loaded !== mix.id && !problem;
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
  const { unmatched } = useLoudnessMatch(deck, gains);
  // The browser hasn't let the audio through the gain yet (no tap on the player): say what's heard, not the gain.
  const readout = matchOn && !unmatched ? formatGainDb(playingGain) : "real level";
  const note = unmeasured ? unmeasuredNote(unmeasured) : null;
  // What's playing (#227): the picked version's tag, beside its version line, and the studio's clip note.
  const playing = playbackLabel(mix);
  const clipped = clipNote(mix);
  const sortAll = (all: Record<string, CommentRow[]>) =>
    Object.fromEntries(Object.entries(all).map(([id, cs]) => [id, cs.toSorted(byTimeline)]));
  const [byVersion, setByVersion] = useState(() => sortAll(initial));
  // GATE #393: the server's comments win again whenever the page re-renders (a Server Action's refresh).
  const [server, setServer] = useState(initial);
  if (server !== initial) {
    setServer(initial);
    setByVersion(sortAll(initial));
  }
  const allComments = byVersion[mix.id] ?? [];
  // Comment counts per version for the sheets outside the player (#292). Sent on every change, including the first
  // render, and again on Make current, so a sheet that missed the first one can count the new current version.
  const commentCounts = useMemo((): CommentCounts => {
    const count = (keep: (c: CommentRow) => boolean) =>
      Object.fromEntries(Object.entries(byVersion).map(([id, cs]) => [id, cs.filter(keep).length]));
    return {
      songId,
      mine: count((c) => commenter.id !== null && c.author_user_id === commenter.id),
      open: count((c) => c.resolved_at === null),
    };
  }, [byVersion, commenter.id, songId]);
  // "Show resolved" (#115): on by default; off hides resolved comments (in This version and All versions, #102) and
  // their pins for this page view.
  const [showResolved, setShowResolved] = useState(true);
  // The pins: the player's version's comments only, whichever view the list shows (#102).
  const comments = showResolved ? allComments : allComments.filter((c) => c.resolved_at === null);
  const viewer = { id: commenter.id, moderator: canSetCurrent, closed: commentsOff };
  const [drafting, setDrafting] = useState(false);
  const [heldAt, setDraftAt] = useState<number | null>(null);
  // A version that can't play after a switch (#38): the audible element is still the old version's, so a time taken
  // from it can be past this version's end. Clamp it, as a switch that works does (onSwitched).
  const stranded = problem !== null && loaded !== mix.id;
  const draftAt =
    stranded && heldAt !== null && typeof mix.duration_ms === "number" ? Math.min(heldAt, mix.duration_ms) : heldAt;
  const [body, setBody] = useState("");
  const [name, setName] = useState(commenter.name);
  // The name field shows until a name is saved; after that "Posting as … · Change" reopens it.
  const [editingName, setEditingName] = useState(commenter.name === "");
  const [pillHot, setPillHot] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Ours after Make current, until the server's (a refresh, e.g. after Manage versions' Save, #248) changes.
  const [madeCurrent, setMadeCurrent] = useState<{ over: string; id: string } | null>(null);
  const currentId = madeCurrent && madeCurrent.over === currentVersionId ? madeCurrent.id : currentVersionId;
  // Manage versions' Save (#248) changes it too, and may set it back to the server's value, which no refresh shows.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CurrentVersionChange>).detail;
      const v = d.songId === songId ? versions.find((x) => x.version_number === d.versionNumber) : undefined;
      if (v) setMadeCurrent({ over: currentVersionId, id: v.id });
    };
    window.addEventListener(CURRENT_VERSION_EVENT, on);
    return () => window.removeEventListener(CURRENT_VERSION_EVENT, on);
  }, [songId, versions, currentVersionId]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent<CommentCounts>(COMMENT_COUNTS_EVENT, { detail: commentCounts }));
  }, [commentCounts, currentId]);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const current = versions.find((v) => v.id === currentId) ?? null;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [settingCurrent, startSettingCurrent] = useTransition();
  const ids = { text: useId(), name: useId(), hint: useId() };

  const playheadMs = () => Math.floor((audioRef.current?.currentTime ?? 0) * 1000);
  const playhead = useMemo(() => ({ now: () => Math.floor((audioRef.current?.currentTime ?? 0) * 1000) }), []);

  // `?t=`: move the playhead there once, as soon as the audio knows its length. It never starts playback.
  // The first element only: hydration hands it over once.
  const startAudio = useRef<HTMLAudioElement | null>(null);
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
    const onSeeking = () => draftingRef.current && !deck.restoring && setDraftAt(Math.floor(audio.currentTime * 1000));
    audio.addEventListener("seeking", onSeeking);
    return () => audio.removeEventListener("seeking", onSeeking);
  }, [audio, deck]);

  function startDraft() {
    if (drafting) return;
    setDrafting(true);
    setDraftAt(playheadMs());
  }

  function reset() {
    setDrafting(false);
    setDraftAt(null);
    setBody("");
    setPillHot(false);
    setError(null);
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
    if (c.at_ms !== null && (mix.duration_ms === null || c.at_ms <= mix.duration_ms)) seek(c.at_ms);
  }

  /** Puts a version on screen and in the URL. */
  function showVersion(id: string) {
    const next = versions.find((v) => v.id === id);
    if (!next) return;
    setVersionId(id);
    setActiveId(null);
    const params = new URLSearchParams(window.location.search);
    params.set("v", String(next.version_number));
    window.history.replaceState(null, "", `?${params}`);
  }

  function switchTo(id: string) {
    setCurrentError(null);
    setDownloadError(null);
    showVersion(id);
  }

  /** Makes the version on screen the song's current one (#90). A fetch, like posting a comment (#72). */
  function makeCurrent() {
    const versionId = mix.id;
    startSettingCurrent(async () => {
      setCurrentError(null);
      try {
        const res = await fetch(`/api/songs/${songId}/current-version`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ versionId }),
        });
        const r = (await res.json()) as { ok: true } | { ok: false; error: string };
        if (r.ok) {
          setMadeCurrent({ over: currentVersionId, id: versionId });
          // Nothing re-renders the page (a refresh would re-sign the audio URL and restart playback), so the project
          // page's track sheet hears about the new current version this way (#246).
          window.dispatchEvent(
            new CustomEvent<CurrentVersionChange>(CURRENT_VERSION_EVENT, { detail: { songId, versionId, versionNumber: mix.version_number } }),
          );
        }
        else setCurrentError(r.error);
      } catch {
        setCurrentError("Couldn't reach the server. Try again.");
      }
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
      const res = await fetch(`/api/mixes/${mix.id}/download`, { cache: "no-store" });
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
    // The version on screen when Post is pressed, even if the listener switches while it's sending.
    const onVersion = mix.id;
    start(async () => {
      setError(null);
      try {
        // A plain fetch, not a Server Action: nothing re-renders the page, so playback carries on (#72).
        // GATE #393: a Server Action that refreshes the page; the new comment arrives in the server's props.
        const r = await postComment({ songId, versionId: onVersion, atMs: draftAt, body, authorName: name });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        setActiveId(r.comment.id);
        setName(r.comment.author_name);
        setEditingName(false);
        reset();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  /** Puts a changed comment (edited, resolved, reopened) back in its version's list. */
  function replaceComment(onVersion: string, row: CommentRow) {
    setByVersion((all) => ({ ...all, [onVersion]: (all[onVersion] ?? []).map((c) => (c.id === row.id ? row : c)) }));
  }

  function removeComment(onVersion: string, id: string) {
    setByVersion((all) => ({ ...all, [onVersion]: (all[onVersion] ?? []).filter((c) => c.id !== id) }));
    setActiveId((a) => (a === id ? null : a));
  }

  const markers = comments.flatMap((c) =>
    c.at_ms === null
      ? []
      : [{ id: c.id, atMs: c.at_ms, label: `${c.author_name}: ${c.body.slice(0, 80)}`, resolved: c.resolved_at !== null }],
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
                      "inline-flex h-control items-center gap-1 rounded-control px-2 font-mono max-sm:px-1.5 text-xs font-medium ring-1 ring-line-active ring-inset hover:bg-surface-raised aria-expanded:bg-surface-raised",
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
  // Download on a phone for a track with one version (#92, mockup 92-phone): its details row holds the name, so it ends
  // the transport row, which has no Match then. A track with several versions keeps it in the details row.
  const phoneDownload = versions.length === 1 && (
    <Button size="sm" onClick={download} disabled={downloading} className="sm:hidden" data-testid="download-phone">
      <DownloadIcon />
      Download
    </Button>
  );

  return (
    <>
      <Card aria-label="Mix" data-version-id={mix.id}>
        <MediaSession audio={audio} playing={isPlaying} durationMs={mix.duration_ms} {...nowPlaying} tracks={tracks} />
        {(versions.length > 1 || actions) && (
          // Picker, then a single's Upload and ⋯ (#246). On a phone the picker spans the row and Upload is in the ⋯ menu
          // (mockup 105-b), so they share one line whatever the version's name.
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            {versions.length > 1 && (
              <div className="min-w-0 max-sm:flex-1">
                <VersionSwitcher
                  versions={versions}
                  value={mix.id}
                  currentId={currentId}
                  onChange={switchTo}
                  onManage={
                    canSetCurrent
                      ? () => window.dispatchEvent(new CustomEvent<{ songId: string }>(MANAGE_VERSIONS_EVENT, { detail: { songId } }))
                      : undefined
                  }
                />
              </div>
            )}
            {actions}
          </div>
        )}
        {/* Always the height of the Make current button (#311), so switching between the current version and an
            older one doesn't move the player. */}
        <div className="flex min-h-control items-center justify-between gap-4">
          {/* On a phone the picker names the version already (mockup 105-b): its name shows once. */}
          <p className={cx("min-w-0 truncate", versions.length > 1 && "max-sm:hidden")}>
            <span className="font-medium">{mix.name}</span>
            {mix.original_filename && <span className="ml-2 font-mono text-xs text-faint">{mix.original_filename}</span>}
          </p>
          <div className={cx("flex shrink-0 items-center gap-4", versions.length > 1 && "max-sm:flex-1 max-sm:justify-between")}>
            <div className="flex items-center gap-2.5">
              <p className="text-sm text-subtle">
                v{mix.version_number}
                {mix.duration_ms !== null && ` · ${formatDuration(mix.duration_ms)}`}
                {/* A phone keeps the room for the name and the tag (mockup 227-a-phone). */}
                <span className="max-sm:hidden"> · {formatBytes(mix.size_bytes)}</span>
              </p>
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
            </div>
            {/* Download (#92 A): the original of the current version, after the file's details. On an older version a
                client gets a line that switches to the current one instead; the studio has Make current there. On a
                phone a track with one version has it at the end of the transport row (mockup 92-phone), but one with
                several keeps it here: Match fills that row (#105), and the picker leaves this one room. */}
            {mix.id === currentId ? (
              <Button
                size="sm"
                onClick={download}
                disabled={downloading}
                className={cx(versions.length === 1 && "max-sm:hidden")}
                data-testid="download"
              >
                <DownloadIcon />
                Download
              </Button>
            ) : (
              !canSetCurrent &&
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
            {canSetCurrent && mix.id !== currentId && (
              <Button size="sm" onClick={makeCurrent} disabled={settingCurrent}>
                {/* The version number is beside it already: a phone keeps the room for the name. No aria-label, so the
                    name is what's shown ("Make current" on a phone; WCAG 2.5.3 Label in Name). */}
                <span>
                  Make <span className="max-sm:hidden">v{mix.version_number} </span>current
                </span>
              </Button>
            )}
          </div>
        </div>
        {/* Studio only (#114): what loudness-matched playback (#91) will level to. Its own line, so the file name
            keeps its room on a phone. */}
        {canSetCurrent && (
          <p className="-mt-2 font-mono text-xs text-subtle" data-testid="loudness-stats">
            {formatLoudnessStats(mix.integrated_lufs ?? null, mix.sample_peak_dbfs ?? null)}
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
          // Raw HTML so React never re-renders the element: the deck owns it once hydrated, and swaps in others.
          slot={<div ref={slotRef} className="hidden" dangerouslySetInnerHTML={{ __html: slotHtml }} />}
          transport={
            <Transport
              audio={audio}
              deck={deck}
              playing={isPlaying}
              durationMs={mix.duration_ms}
              label={`v${mix.version_number}, ${mix.name}`}
              tracks={tracks}
              trailing={
                <>
                  {matchControl}
                  {phoneDownload}
                </>
              }
              failed={message !== null}
            />
          }
          peaks={mix.peaks}
          loudness={mix.loudness}
          durationMs={mix.duration_ms}
          audio={audio}
          markers={markers}
          draftMs={drafting ? draftAt : null}
          draftHighlighted={pillHot}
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

        {commentsOff ? (
          <p className="text-sm text-subtle" data-testid="comments-off">
            Comments are off for this link. To ask for changes, use the note in your review below.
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
            {drafting && editingName && (
              <div className="flex flex-col gap-1">
                <label htmlFor={ids.name} className="text-sm font-medium">
                  Your name
                </label>
                <Input
                  id={ids.name}
                  value={name}
                  maxLength={MAX_NAME}
                  autoComplete="name"
                  onChange={(e) => setName(e.target.value)}
                  className="w-full max-w-xs"
                />
              </div>
            )}
            {drafting && !editingName && (
              <p className="text-sm text-subtle">
                Posting as <span className="font-medium text-foreground">{name}</span> ·{" "}
                {commenter.kind === "engineer" ? (
                  // An engineer's name is their profile's (ADR 0011): change it there, not per comment.
                  <ButtonLink href="/profile" variant="link" size="sm">
                    Change in profile
                  </ButtonLink>
                ) : (
                  <Button variant="link" size="sm" onClick={() => setEditingName(true)}>
                    Change name
                  </Button>
                )}
              </p>
            )}

            {/* On a phone the field itself is 32 px tall (#105), so a tap anywhere in the box lands in it. */}
            <div className="flex flex-col gap-1.5 rounded-control border border-line-strong bg-surface p-3 focus-within:border-focus-ring max-sm:py-2">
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
                        {formatTimecode(draftAt)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove timestamp ${formatTimecode(draftAt)}`}
                        onClick={() => {
                          setDraftAt(null);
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
                </div>
              )}
              <textarea
                ref={textRef}
                id={ids.text}
                {...{ [COMPOSER_ATTR]: "" }}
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
                    reset();
                    e.currentTarget.blur();
                  }
                }}
                data-composer
                className="resize-y bg-transparent text-foreground placeholder:text-faint max-sm:min-h-8 max-sm:py-1"
              />
            </div>

            {drafting && (
              <div className="flex items-center gap-3">
                <Button type="submit" variant={postVariant} disabled={pending || switching || body.trim() === "" || name.trim() === ""}>
                  {pending ? "Posting…" : "Post comment"}
                </Button>
                <Button variant="link" size="sm" onClick={reset} disabled={pending}>
                  Cancel
                </Button>
                <span className="ml-auto hidden text-xs text-subtle sm:inline">⌘/Ctrl+Enter to post</span>
              </div>
            )}
            {error && <ErrorText>{error}</ErrorText>}
          </form>
        )}
      </Card>

      {between && <PlayheadContext value={playhead}>{between}</PlayheadContext>}

      <CommentList
        versions={versions}
        byVersion={byVersion}
        playerVersionId={mix.id}
        currentId={currentId}
        viewer={viewer}
        showResolved={showResolved}
        onShowResolved={setShowResolved}
        activeId={activeId}
        onSelect={select}
        onChanged={replaceComment}
        onDeleted={removeComment}
      />
    </>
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
