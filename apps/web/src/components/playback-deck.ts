import "client-only";
import { canRetry, clampTime, FADE_S, fadeLevel, inSync, isStale, pushRecent, SWAP_LOCK_MS, versionsToKeep } from "@/lib/deck-rules";
import { needsCheck, problemFromMediaError, problemFromSigning, type PlaybackProblem } from "@/lib/playback-problem-rules";
import { alignCopy, canDecode, guessFrame, HANDOVER_FADE_S, MATCH_WINDOW } from "@/lib/gapless-rules";
import { DecodedMedia, JOINED, type DeckMedia, type JoinedDetail } from "@/components/decoded-media";
import { fetchDecoded, NotDecodable, Refused, tapSource } from "@/components/gapless";

type Entry = {
  el: HTMLAudioElement;
  versionId: string;
  /** When its URL was signed (Date.now()), to re-sign before it expires (#72). */
  signedAt: number;
  /** Has loaded its metadata, so it can be positioned and played. */
  ready: boolean;
  /** Removes this deck's listeners from the element. */
  off: () => void;
};

export type DeckSnapshot = {
  /**
   * What's audible: the transport, the waveform and the playhead follow it. An `<audio>`, or the decoded play-through
   * once a track has handed over to it (#658).
   */
  audio: DeckMedia;
  /** The version `audio` plays. During a switch it still names the old one, so the caller can hold off posting. */
  loaded: string;
  /**
   * The version on screen can't play (#38), and why: a fresh URL didn't help, its URL couldn't be signed, its file is
   * missing or the browser can't decode it. Nothing plays meanwhile; `retry()` tries again.
   */
  problem: { versionId: string; kind: PlaybackProblem } | null;
  /** Every element the deck holds, the audible one included, and the decoded play-through (loudness matching routes each one). */
  elements: readonly DeckMedia[];
};

/** A track the page shows or plays on to (#658): what the deck decodes for gapless joins, and how long it is. */
export type TrackInfo = { trackId: string; versionId: string; durationMs: number | null };

/**
 * Loudness matching's audio graph, as the deck needs it (#159, #658): the page's context once it runs, each media's fade
 * GainNode (the deck's cross-fades), and an element's source node (the hand-over's tap listens to it).
 */
export type DeckRouting = {
  context(): AudioContext | null;
  fade(media: DeckMedia): GainNode | undefined;
  source(media: DeckMedia): AudioNode | undefined;
};

/** A decoded copy on its way or done (#658). Null: it couldn't be fetched or decoded, or won't be (raw AAC). */
type Decoded = { buffer: AudioBuffer; frames: number };
type Copy = { versionId: string; done: Promise<Decoded | null>; abort: AbortController };

/** A signed playback URL and when it was signed (Date.now()), so a stale one is signed again (#72). */
export type Signed = { url: string; signedAt: number };

export type DeckEvents = {
  /** A picked version is now the one playing, at the carried time. */
  onSwitched?: (versionId: string) => void;
};

const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;
/** How long a seek waits for enough data to play from before it goes ahead anyway (play() waits for the rest). */
const CANPLAY_WAIT_MS = 3_000;

/** A signing request that failed: `status` is the response's, null when the request itself failed. */
class SignError extends Error {
  readonly status: number | null;

  constructor(status: number | null) {
    super(`playback URL: ${status ?? "no response"}`);
    this.status = status;
  }
}

/** A fresh URL for the audible version loaded no better: `code` is its MediaError's. */
class FreshUrlFailed extends Error {
  readonly code: number | undefined;

  constructor(code: number | undefined) {
    super("fresh URL failed too");
    this.code = code;
  }
}

/**
 * True when this browser can fetch the first bytes of `url` (#38): storage has a file, but only the browser can say
 * whether storage, CORS or the network let it through. Then a failure to open it is the format.
 */
async function canFetch(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { range: "bytes=0-15" }, mode: "cors", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Fired on an element the deck lets go of. Dropping its source fires neither "error" nor `ok` (and clears a seek without
 * "seeked"), so without it a switch or load waiting on that element would never settle and hold the deck (#432).
 */
const RELEASED = "mixdown:released";

/** Resolves on the first of `ok` (or at once when `already`), rejects on the element's "error" or its release. */
function when(el: HTMLAudioElement, ok: string, already: boolean, timeoutMs?: number): Promise<void> {
  if (el.error) return Promise.reject(el.error);
  if (already) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => () => {
      el.removeEventListener(ok, onOk);
      el.removeEventListener("error", onError);
      el.removeEventListener(RELEASED, onReleased);
      clearTimeout(timer);
      fn();
    };
    const onOk = done(resolve);
    const onError = done(() => reject(el.error ?? new Error("audio error")));
    const onReleased = done(() => reject(new Error("audio released")));
    const timer = timeoutMs === undefined ? undefined : setTimeout(onOk, timeoutMs);
    el.addEventListener(ok, onOk);
    el.addEventListener("error", onError);
    el.addEventListener(RELEASED, onReleased);
  });
}

/** Moves `el` to `at` and resolves once it has data to play from there (or after a while: play() waits for the rest). */
async function seekTo(el: HTMLAudioElement, at: number) {
  if (Math.abs(el.currentTime - at) > 0.01) {
    const seeked = when(el, "seeked", false);
    el.currentTime = at;
    await seeked;
  }
  // At the end there's nothing more to buffer.
  if (!atEnd(el, at)) await when(el, "canplay", el.readyState >= HAVE_FUTURE_DATA, CANPLAY_WAIT_MS);
}

/** True when `at` is the element's end: play() there would start it again from 0:00 (HTML spec). */
function atEnd(el: HTMLAudioElement, at: number) {
  return Number.isFinite(el.duration) && at >= el.duration - 0.05;
}

/** False on iOS, where `volume` is read-only and always 1. */
let volumeWorks: boolean | null = null;
export function canSetVolume() {
  if (volumeWorks === null) {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    volumeWorks = probe.volume === 0.5;
  }
  return volumeWorks;
}

/**
 * The project page's audio (#159, #432): one `<audio>` per version the page has played, so a switch never waits in
 * silence, and one deck per page (ADR 0029), so the audio carries on when the track on screen changes.
 *
 * Picking a version loads it on its own element, off screen, while the current one keeps playing. Once it has data at
 * the current time, it starts and the two cross-fade over FADE_S; then it takes the old one's place on screen (the
 * transport, waveform and playhead follow it). Until then the old one plays on, so the playhead never shows 0:00.
 * Going back to a version heard before reuses its element and its buffered audio: no new request unless its URL is
 * about to expire. Only the KEEP most recently heard are kept; the rest are released. Paused stays paused.
 *
 * Expiring URLs (#72): the page's first URL is the server-rendered element's. When the audible one is about to expire
 * (on play or seek) or fails to load, a fresh URL loads on a new element and cross-fades in the same way, so a re-sign
 * mid-track has no gap either. A fresh URL that fails too, or a second failure within RETRY_GAP_MS, sets `problem`.
 *
 * Can't play (#38): a version on screen that won't load (its URL can't be signed, a fresh URL fails too, its file is
 * missing, the browser can't decode it) sets `problem` with the reason, and whatever was playing pauses: the picker
 * stays on the version picked, so its message shows in its own player. `retry()` signs and loads it again.
 *
 * A browser that won't start an element the listener never pressed play on (iOS may refuse) gets today's swap
 * instead: the new URL goes on the element that's playing, which carries the time over once it loads.
 *
 * Another track (#432, ADR 0029 point 1): `startTrack` puts it on the audible element from its start, playing or not as
 * asked. The same element: a browser that let it play once lets it play on (iOS, a locked phone), and loudness
 * matching's graph stays. The old track's other versions are released. `switchTo` only switches within the deck's track,
 * so a player still showing the last track can't switch the new one back.
 *
 * Fades go through `fadeNode` (loudness matching's per-element GainNode, once it routes an element) or the element's
 * `volume`. Where neither works (iOS without Web Audio) the swap is a hard cut, never two versions at once.
 */
export class PlaybackDeck {
  private readonly slot: HTMLElement;
  private readonly events: () => DeckEvents;
  /** The track the deck plays (#432): versions switch inside it, `startTrack` moves to another. */
  private trackId: string;
  /** True while `startTrack` signs: a version picked meanwhile waits until the element has left the last track. */
  private trackPending = false;
  private entries = new Map<string, Entry>();
  private active: Entry;
  private target: string;
  private recent: string[];
  private loading = new Map<string, Promise<void>>();
  private committing = false;
  /** Settles when the swap holding the lock (`committing`) is over, fade included. */
  private swapDone: Promise<unknown> = Promise.resolve();
  private refreshing = false;
  private lastRefresh = -Infinity;
  private problem: DeckSnapshot["problem"] = null;
  private destroyed = false;
  private listeners = new Set<() => void>();
  private snapshot: DeckSnapshot;
  private fades = new Map<DeckMedia, () => void>();
  /** True while the deck moves the audible element's playhead itself, so the caller can ignore that seek. */
  restoring = false;
  private routing: DeckRouting | null = null;
  /** The listener's volume (#105, the transport's slider): every level the deck sets is scaled by it. */
  private vol = 1;
  /** When each element's running fade ends (performance.now()), so a volume change waits for it. */
  private fadeEnds = new Map<DeckMedia, number>();
  private volumeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The decoded play-through (#658): built for a hand-over, audible from it (`decodedAudible`) until a jump or a switch drops it. */
  private decoded: DecodedMedia | null = null;
  private decodedAudible = false;
  /** The track on screen and the one after it, from the page: what's decoded (ADR 0029 point 4). */
  private onScreen: TrackInfo | null = null;
  private upNext: TrackInfo | null = null;
  /** Decoded copies on their way or done: the playing track's and the next one's, never more. */
  private copies = new Map<string, Copy>();
  private handing = false;
  /** Versions whose hand-over gave up (no match, can't decode): their track joins with play-on's gap. */
  private noHandOver = new Set<string>();
  /** Checked before each gapless join: false holds play at the end of the track (a comment being written, #432). */
  canJoin: () => boolean = () => true;

  /**
   * @param slot holds the server-rendered `<audio>` for `versionId`; switched-in elements take its place there.
   * @param signedAt when that element's URL was signed, on this browser's clock.
   * @param events read on each use, so the caller can pass fresh callbacks every render.
   */
  constructor(slot: HTMLElement, trackId: string, versionId: string, signedAt: number, events: () => DeckEvents) {
    this.slot = slot;
    this.events = events;
    this.trackId = trackId;
    const el = slot.querySelector("audio");
    if (!el) throw new Error("PlaybackDeck: no <audio> in the slot");
    this.active = this.track(el, versionId, signedAt);
    this.active.ready = el.readyState >= HAVE_METADATA;
    this.entries.set(versionId, this.active);
    this.target = versionId;
    this.recent = [versionId];
    this.snapshot = this.makeSnapshot();
    // It may have failed before the deck existed (an expired URL on a restored tab). After a microtask: React's Strict
    // Mode builds a deck, destroys it and builds another at once, and only the one that stays should re-sign.
    queueMicrotask(() => {
      if (!this.destroyed && el.error && this.active.el === el) this.onActiveError();
    });
  }

  /** The track playing, or paused on (#432). */
  get playingTrack() {
    return this.trackId;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  /** The version a media holds (an element keeps its version, except after the iOS fallback swap; the decoded play-through moves on at each join). */
  versionOf(el: DeckMedia): string | undefined {
    if (el === this.decoded) return this.decoded.versionId;
    if (this.active.el === el) return this.active.versionId;
    for (const e of this.entries.values()) if (e.el === el) return e.versionId;
    return undefined;
  }

  /** The listener's volume, 0–1 (#105). */
  get volume() {
    return this.vol;
  }

  /**
   * Sets the listener's volume (#105): on the audible element's fade node once it plays through Web Audio, else its
   * `volume`. Where neither works (iOS without Web Audio, where `volume` is read-only) the phone's buttons set it.
   */
  setVolume(v: number) {
    this.vol = Math.min(1, Math.max(0, v));
    // A switch's fade-in still running (#159): let it finish, then set the new level, so the incoming version never
    // jumps to full level while the outgoing one is still fading out.
    const el = this.media;
    const left = (this.fadeEnds.get(el) ?? 0) - performance.now();
    if (left > 0) {
      clearTimeout(this.volumeTimer);
      this.volumeTimer = setTimeout(() => !this.destroyed && this.media === el && this.level(el, 1, 0), left + 10);
    } else this.level(el, 1, 0);
  }

  /** The comment box changed: a decoded play-through re-checks `canJoin` now rather than on its next tick (#658). */
  holdChanged() {
    this.decoded?.holdChanged();
  }

  /** Set by loudness matching: its audio graph, once it routes the deck's media through Web Audio (null to stop). */
  setRouting(routing: DeckRouting | null) {
    this.routing = routing;
    if (!routing) this.dropDecoded();
    else this.maybeHandOver();
  }

  /**
   * The track on screen and the one that plays on after it (#658), from the page on every render: while the deck plays
   * the track on screen, the next one is decoded for a gapless join. A page showing another track says nothing about
   * what follows the one playing.
   */
  setTracks(onScreen: TrackInfo | null, next: TrackInfo | null) {
    if (this.destroyed) return;
    this.onScreen = onScreen;
    if (onScreen?.trackId !== this.trackId) return;
    if (next?.trackId !== this.upNext?.trackId || next?.versionId !== this.upNext?.versionId) {
      this.upNext = next;
      this.syncNext();
    }
    this.maybeHandOver();
  }

  /** Puts `versionId` of `trackId` on: at once for one the page holds ready, else once it has loaded. Only within the deck's track. */
  switchTo(trackId: string, versionId: string) {
    if (this.destroyed || trackId !== this.trackId || versionId === this.target) return;
    this.target = versionId;
    if (this.trackPending) {
      this.emit(); // loaded once `startTrack` has moved the element
      return;
    }
    // Another version's problem doesn't follow the listener; going back to it tries it again.
    if (this.problem?.versionId !== versionId) this.problem = null;
    this.emit();
    if (versionId === this.active.versionId) return; // back to the one playing: the switch in progress is dropped
    void this.load(versionId);
    this.pump();
  }

  /**
   * Puts another track on (#432): `versionId` of `trackId`, from its start, on the audible element, playing if `play`.
   * With a fresh `signed` URL it starts at once (from a track's "ended", a locked iPhone allows only that); else it
   * signs one first.
   */
  async startTrack(trackId: string, versionId: string, play: boolean, signed?: Signed | null) {
    if (this.destroyed || trackId === this.trackId) return;
    // Next to the track already decoded (#658): it starts at once, from memory, and its own next join stays gapless.
    const d = this.decoded;
    if (this.decodedAudible && d?.next && d.next.trackId === trackId && d.next.versionId === versionId) {
      d.skipToNext(play);
      this.adoptTrack(trackId, versionId);
      return;
    }
    this.trackId = trackId;
    this.target = versionId;
    this.problem = null;
    let s = signed && !isStale(signed.signedAt, Date.now()) ? signed : null;
    this.trackPending = !s; // a newer track change takes over the flag from an older one still signing
    if (!s) {
      try {
        s = await this.sign(versionId);
      } catch (e) {
        console.error(e);
        if (this.destroyed || this.trackId !== trackId) return;
        // The element still moves to the new track, empty, so Try again signs it again from 0:00 (`retry`'s re-sign of
        // the audible version), not from where the last track ended.
        this.put(versionId, null, false);
        this.fail(versionId, problemFromSigning(e instanceof SignError ? e.status : null));
        this.afterTrackChange(versionId);
        return;
      } finally {
        if (this.trackId === trackId) this.trackPending = false;
      }
      if (this.destroyed || this.trackId !== trackId) return;
    }
    this.put(versionId, s, play);
    this.afterTrackChange(versionId);
  }

  /** A version picked on the new track's page while `startTrack` signed: now it loads and switches in. */
  private afterTrackChange(versionId: string) {
    if (this.target === versionId) return;
    void this.load(this.target);
    this.pump();
  }

  /** A signed URL for `versionId`, to start it later without waiting (#432: the next track, signed ahead). */
  presign(versionId: string): Promise<Signed> {
    return this.sign(versionId);
  }

  /** Try again (#38): signs and loads the version on screen again, without reloading the page. */
  retry() {
    if (this.destroyed || !this.problem) return;
    const { versionId } = this.problem;
    this.problem = null;
    this.emit();
    if (versionId === this.active.versionId) {
      this.lastRefresh = -Infinity; // the listener asked: no waiting out RETRY_GAP_MS
      void this.refreshActive(true);
    } else if (versionId === this.target) {
      void this.load(versionId);
      this.pump();
    }
  }

  destroy() {
    this.dropDecoded();
    this.destroyed = true;
    clearTimeout(this.volumeTimer);
    for (const stop of this.fades.values()) stop();
    for (const e of [...this.entries.values()]) {
      // The audible one stays in the slot (React removes it with the player, which pauses it); it may be adopted again.
      if (e === this.active) {
        e.off();
        e.el.volume = 1;
      } else this.release(e);
    }
    this.listeners.clear();
  }

  // --- Internals ---

  // --- Gapless joins (#658, ADR 0029 point 2) ---

  /**
   * Starts a hand-over when it can: the element plays the track on screen, the context runs (the listener has pressed
   * the player), and both it and the next track can be decoded. Called on the element's time updates, so it waits for
   * whatever is missing.
   */
  private maybeHandOver() {
    if (this.destroyed || this.handing || this.decoded || this.trackPending || this.committing || this.refreshing) return;
    const ctx = this.routing?.context();
    const entry = this.active;
    const cur = this.onScreen;
    const next = this.upNext;
    if (!ctx || ctx.state !== "running" || entry.el.paused || entry.el.seeking || entry.el.readyState < HAVE_METADATA) return;
    if (!cur || cur.trackId !== this.trackId || cur.versionId !== entry.versionId || this.target !== entry.versionId) return;
    if (!next || !canDecode(next.durationMs) || !canDecode(cur.durationMs) || this.noHandOver.has(entry.versionId)) return;
    this.handing = true;
    void this.handOver(ctx, entry, cur).finally(() => (this.handing = false));
  }

  /**
   * The hand-over (spike #609): the playing track is decoded while its element streams; then what the element just played
   * is matched against the copy to find the exact sample, and the copy starts there, cross-fading over 20 ms. Tried
   * three times (the element may be seeking, or playing a part that's hard to match); after that this track joins the
   * next with play-on's gap.
   */
  private async handOver(ctx: AudioContext, entry: Entry, cur: TrackInfo) {
    const still = () => !this.destroyed && this.active === entry && !this.committing && this.target === entry.versionId && this.trackId === cur.trackId;
    this.syncNext();
    const decoded = await this.copy(cur, entry);
    if (!still()) return;
    if (!decoded) {
      this.noHandOver.add(entry.versionId);
      return;
    }
    const { buffer, frames } = decoded;
    const media = new DecodedMedia(ctx, { trackId: cur.trackId, versionId: cur.versionId, buffer, frames });
    media.canJoin = () => this.canJoin();
    media.addEventListener(JOINED, (e) => {
      if (this.decoded === media) this.adoptTrack((e as CustomEvent<JoinedDetail>).detail.trackId, (e as CustomEvent<JoinedDetail>).detail.versionId);
    });
    this.decoded = media;
    this.emit(); // loudness matching routes it like an element, before it's heard
    const fadeEl = this.routing?.fade(entry.el);
    const source = this.routing?.source(entry.el);
    if (!fadeEl || !source || !this.routing?.fade(media)) {
      this.dropDecoded(media, true); // routed on the next try
      return;
    }
    this.level(media, 1, 0);
    let tap;
    try {
      tap = await tapSource(ctx, source);
    } catch (e) {
      console.error(e);
      this.noHandOver.add(entry.versionId);
      this.dropDecoded(media);
      return;
    }
    let committed = false;
    let paused = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((r) => setTimeout(r, attempt === 0 ? 150 : 1000));
        if (!still() || this.decoded !== media) return;
        // Paused: tried again when it plays, with the copies already decoded.
        if (entry.el.paused) return void (paused = true);
        if (entry.el.seeking) continue;
        const elementTime = entry.el.currentTime;
        const contextTime = ctx.currentTime;
        const heard = await tap.read();
        if (!still() || this.decoded !== media) return;
        if (heard.filled < MATCH_WINDOW || heard.endFrame < 0 || entry.el.paused || entry.el.seeking) continue;
        const rate = ctx.sampleRate;
        const window = heard.data.subarray(heard.data.length - MATCH_WINDOW);
        const match = alignCopy(window, buffer.getChannelData(0), guessFrame(elementTime, contextTime, heard.endFrame, rate));
        if (!match.ok) continue;
        const handFrame = Math.ceil((ctx.currentTime + 0.1) * rate);
        const offset = match.at + (handFrame - heard.endFrame);
        if (offset >= frames - rate) break; // under a second left: play-on's join will do
        this.commitHandOver(ctx, entry, media, handFrame / rate, offset, fadeEl);
        committed = true;
        return;
      }
      this.noHandOver.add(entry.versionId);
    } finally {
      tap.close();
      // Given up, or overtaken (a switch, a jump, a pause mid-try): the element plays on, as it was.
      if (!committed) this.dropDecoded(media, paused);
    }
  }

  /** The copy takes over at context time `at` from frame `offset`: the element fades out under it, then stops and lets go of its file. */
  private commitHandOver(ctx: AudioContext, entry: Entry, media: DecodedMedia, at: number, offset: number, fadeEl: GainNode) {
    media.startAt(at, offset, HANDOVER_FADE_S);
    this.fades.get(entry.el)?.();
    const p = fadeEl.gain;
    p.cancelScheduledValues(ctx.currentTime);
    p.setValueAtTime(p.value, ctx.currentTime);
    p.setValueAtTime(p.value, at);
    p.linearRampToValueAtTime(0, at + HANDOVER_FADE_S);
    // The player follows the copy from now: its time is the element's, to the sample.
    this.decodedAudible = true;
    const stop = () => {
      media.removeEventListener("pause", stop);
      clearTimeout(timer);
      if (this.active !== entry || this.destroyed) return;
      entry.el.pause();
      // Its streamed audio isn't needed any more (memory, ADR 0029 point 4). It stays the audible element: a jump or a
      // fallback join puts the next URL on it, which a locked iPhone allows.
      entry.ready = false;
      entry.signedAt = 0;
      entry.el.removeAttribute("src");
      entry.el.load();
    };
    // Paused before the hand-over's moment: the element mustn't play on alone.
    media.addEventListener("pause", stop);
    const timer = setTimeout(stop, (at - ctx.currentTime + HANDOVER_FADE_S) * 1000 + 50);
    this.emit();
    this.syncNext();
  }

  /**
   * The decoded play-through moved on to another track (a join, or Next to the track decoded ahead): the deck plays that
   * track now. Its element lets go of the last track's versions; the page follows (`JOINED`) and says what comes next.
   */
  private adoptTrack(trackId: string, versionId: string) {
    this.trackId = trackId;
    this.target = versionId;
    this.problem = null;
    this.trackPending = false;
    this.noHandOver.clear();
    this.upNext = null; // the page says what follows this one when it shows it
    const from = this.active;
    for (const e of [...this.entries.values()]) if (e !== from) this.release(e);
    from.off();
    this.entries.clear();
    const entry = this.track(from.el, versionId, 0);
    this.active = entry;
    this.entries.set(versionId, entry);
    this.recent = [versionId];
    this.syncNext();
    this.emit();
  }

  /**
   * Keeps the decoded copies to the playing track's and the next one's (at most two, ADR 0029 point 4), and gives the
   * play-through its next track once decoded.
   */
  private syncNext() {
    const d = this.decoded;
    const playing = d ? d.current.versionId : this.handing ? this.active.versionId : null;
    const next = this.upNext && canDecode(this.upNext.durationMs) ? this.upNext : null;
    for (const [id, c] of this.copies)
      if (id !== playing && id !== next?.versionId) {
        c.abort.abort();
        this.copies.delete(id);
      }
    if (!d && !this.handing) return;
    if (d && d.next && d.next.versionId !== next?.versionId) d.setNext(null);
    if (!next || (d?.next && d.next.versionId === next.versionId)) return;
    void this.copy(next).then((copy) => {
      const now = this.decoded;
      if (!copy || !now || this.upNext?.versionId !== next.versionId || now.current.versionId === next.versionId) return;
      now.setNext({ trackId: next.trackId, versionId: next.versionId, ...copy });
    });
  }

  /**
   * A track's decoded copy, fetched once per version: from the playing element's own URL while it's fresh (the HTTP cache
   * may answer), else a fresh one; a 403 (expired, ADR 0029 point 4) gets one fresh URL and tries again.
   */
  private copy(t: TrackInfo, playing?: Entry): Promise<Decoded | null> {
    const have = this.copies.get(t.versionId);
    if (have) return have.done;
    const ctx = this.routing?.context();
    if (!ctx) return Promise.resolve(null);
    const abort = new AbortController();
    const done = (async () => {
      const own = playing && !isStale(playing.signedAt, Date.now()) ? playing.el.currentSrc || playing.el.src : "";
      for (let i = 0; i < 2; i++) {
        const url = i === 0 && own ? own : (await this.sign(t.versionId)).url;
        try {
          return await fetchDecoded(ctx, url, t.durationMs, abort.signal);
        } catch (e) {
          if (!(e instanceof Refused) || i === 1) throw e;
        }
      }
      return null;
    })().catch((e) => {
      if (!abort.signal.aborted && !(e instanceof NotDecodable)) console.error(e);
      return null;
    });
    this.copies.set(t.versionId, { versionId: t.versionId, done, abort });
    return done;
  }

  /** Drops the decoded play-through (or only `which`, if it's still the one) and its copies unless `keepCopies`: the element plays again. */
  private dropDecoded(which?: DecodedMedia, keepCopies = false) {
    const d = this.decoded;
    if (which && d !== which) return;
    if (!keepCopies) {
      for (const c of this.copies.values()) c.abort.abort();
      this.copies.clear();
    }
    if (!d) return;
    this.decoded = null;
    this.decodedAudible = false;
    this.fades.get(d)?.();
    this.fadeEnds.delete(d);
    d.destroy();
    this.emit();
  }

  /**
   * `startTrack`'s swap: the audible element takes the new track's URL; every other element is the old track's. With no
   * URL (signing failed) it's emptied, its entry stale so the next try signs again.
   */
  private put(versionId: string, signed: Signed | null, play: boolean) {
    // A jump drops the decoded play-through (ADR 0029 point 2): the picked track streams on the element at once.
    this.dropDecoded();
    this.noHandOver.clear();
    this.upNext = null;
    const from = this.active;
    for (const e of [...this.entries.values()]) if (e !== from) this.release(e);
    from.off();
    this.fades.get(from.el)?.();
    // The element stays, but its old source goes: an iOS-fallback switch waiting on it gives up.
    from.el.dispatchEvent(new Event(RELEASED));
    this.entries.clear();
    // A new entry on the same element: a switch or re-sign still holding the old one sees it's no longer audible.
    const entry = this.track(from.el, versionId, signed?.signedAt ?? 0);
    this.active = entry;
    this.entries.set(versionId, entry);
    this.recent = [versionId];
    const el = entry.el;
    el.preload = "auto";
    this.level(el, 1, 0);
    if (!signed) {
      el.removeAttribute("src");
      el.load();
      this.emit();
      return;
    }
    el.src = signed.url; // from 0:00
    when(el, "loadedmetadata", false).then(
      () => (entry.ready = true),
      () => {}, // its "error" listener re-signs or says why
    );
    if (play) el.play().catch(() => {});
    this.emit();
  }

  private emit() {
    this.snapshot = this.makeSnapshot();
    for (const l of this.listeners) l();
  }

  private makeSnapshot(): DeckSnapshot {
    const elements: DeckMedia[] = [...this.entries.values()].map((e) => e.el);
    if (!elements.includes(this.active.el)) elements.push(this.active.el);
    if (this.decoded) elements.push(this.decoded);
    return { audio: this.media, loaded: this.active.versionId, problem: this.problem, elements };
  }

  /** What's audible: the decoded play-through once a track has handed over to it, else the active element. */
  private get media(): DeckMedia {
    return this.decodedAudible && this.decoded ? this.decoded : this.active.el;
  }

  /** A fresh signed URL. `check` (#38): storage confirms the file exists first, answering 410 if it doesn't. */
  private async sign(versionId: string, check = false): Promise<Signed> {
    let res: Response;
    try {
      res = await fetch(`/api/versions/${versionId}/playback${check ? "?check=1" : ""}`, { cache: "no-store" });
    } catch {
      throw new SignError(null);
    }
    if (!res.ok) throw new SignError(res.status);
    const { url } = (await res.json()) as { url: string };
    return { url: new URL(url, document.baseURI).href, signedAt: Date.now() };
  }

  /**
   * Why `versionId`'s element failed with `code` (#38). A browser reports a missing file the same way as a format it
   * can't play, so for those codes storage is asked whether the file exists.
   */
  private async diagnose(versionId: string, code: number | null | undefined): Promise<PlaybackProblem> {
    if (!needsCheck(code)) return problemFromMediaError(code, null);
    let url: string;
    try {
      url = (await this.sign(versionId, true)).url;
    } catch (e) {
      return problemFromMediaError(code, e instanceof SignError ? e.status : null);
    }
    return problemFromMediaError(code, 200, await canFetch(url));
  }


  private createAudio(url: string) {
    const el = document.createElement("audio");
    // CORS on every track (ADR 0003, #91): Web Audio gets only silence from a cross-origin file fetched without it.
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    // No native controls: the player's own transport drives it (#105).
    el.className = this.active.el.className;
    el.textContent = "Your browser can't play this file.";
    el.src = url;
    return el;
  }

  /** Listens to an element for what matters while it's the audible one: an expiring URL and load errors (#72). */
  private track(el: HTMLAudioElement, versionId: string, signedAt: number): Entry {
    const entry: Entry = { el, versionId, signedAt, ready: false, off: () => {} };
    const audible = () => !this.destroyed && this.active === entry;
    const onPlay = () => audible() && isStale(entry.signedAt, Date.now()) && void this.refreshActive();
    const onSeeking = () => audible() && !this.restoring && isStale(entry.signedAt, Date.now()) && void this.refreshActive();
    const onError = () => audible() && this.onActiveError();
    // While it plays, it may hand over to its decoded copy (#658).
    const onTime = () => audible() && this.maybeHandOver();
    el.addEventListener("play", onPlay);
    el.addEventListener("seeking", onSeeking);
    el.addEventListener("error", onError);
    el.addEventListener("timeupdate", onTime);
    entry.off = () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("seeking", onSeeking);
      el.removeEventListener("error", onError);
      el.removeEventListener("timeupdate", onTime);
    };
    return entry;
  }

  private onActiveError() {
    // While a fresh URL is on its way, the old one failing is expected.
    if (this.refreshing) return;
    if (canRetry(this.lastRefresh, Date.now())) void this.refreshActive(true);
    else void this.failElement(this.active.versionId, this.active.el.error?.code);
  }

  /**
   * `versionId` can't play, for `kind`: said only while it's the version on screen (a failure of one the listener
   * has switched away from doesn't matter any more). Whatever is audible pauses, so nothing plays under the message.
   */
  private fail(versionId: string, kind: PlaybackProblem) {
    if (this.destroyed || this.target !== versionId) return;
    this.problem = { versionId, kind };
    this.media.pause();
    this.emit();
  }

  /** An element's load error, diagnosed first (#38). Read the code before releasing the element (that clears it). */
  private async failElement(versionId: string, code: number | null | undefined) {
    const kind = await this.diagnose(versionId, code);
    this.fail(versionId, kind);
  }

  private release(entry: Entry) {
    entry.off();
    this.fades.get(entry.el)?.();
    this.fadeEnds.delete(entry.el);
    entry.el.pause();
    entry.el.dispatchEvent(new Event(RELEASED));
    entry.el.removeAttribute("src");
    entry.el.load(); // frees its buffered audio
    if (this.entries.get(entry.versionId) === entry) this.entries.delete(entry.versionId);
  }

  /** Releases what's no longer kept (KEEP most recently heard, plus the target and anything still loading). */
  private evict() {
    const keep = versionsToKeep(this.recent, this.target, this.loading.keys());
    for (const e of [...this.entries.values()]) if (e !== this.active && !keep.has(e.versionId)) this.release(e);
  }

  /** Signs and loads a version's element (once at a time per version), then lets the switch go ahead. */
  private load(versionId: string) {
    const existing = this.loading.get(versionId);
    if (existing) return existing;
    const run = (async () => {
      let entry = this.entries.get(versionId);
      // A kept element is reused as it is, unless its URL is about to expire or it failed.
      if (!entry || entry.el.error || isStale(entry.signedAt, Date.now())) {
        let signed;
        try {
          signed = await this.sign(versionId);
        } catch (e) {
          console.error(e);
          this.fail(versionId, problemFromSigning(e instanceof SignError ? e.status : null));
          return;
        }
        if (this.destroyed) return;
        if (entry) this.release(entry);
        entry = this.track(this.createAudio(signed.url), versionId, signed.signedAt);
        this.entries.set(versionId, entry);
        this.emit(); // a new element for loudness matching to route
      }
      entry.el.preload = "auto"; // the server-rendered one only loaded metadata
      try {
        await when(entry.el, "loadedmetadata", entry.el.readyState >= HAVE_METADATA);
        entry.ready = true;
      } catch {
        const code = entry.el.error?.code;
        this.release(entry);
        this.emit();
        // The picked version's audio won't load: say why.
        if (!this.destroyed && this.target === versionId) await this.failElement(versionId, code);
      }
    })().finally(() => {
      this.loading.delete(versionId);
      if (!this.destroyed) {
        this.evict();
        this.pump();
      }
    });
    this.loading.set(versionId, run);
    return run;
  }

  /** Puts the target on once its element is ready. One switch at a time; a newer pick is picked up after. */
  private pump() {
    if (this.committing || this.destroyed || this.target === this.active.versionId) return;
    const entry = this.entries.get(this.target);
    if (!entry?.ready || this.loading.has(this.target)) return;
    this.committing = true;
    this.swapDone = this.swapIn(entry, () => !this.destroyed && this.target === entry.versionId).finally(() => {
      this.committing = false;
      this.pump();
    });
  }

  /** Lines `entry` up with the audible element and swaps it in. Gives up quietly when `wanted()` turns false. */
  private async swapIn(entry: Entry, wantedBy: () => boolean): Promise<boolean> {
    const from = this.active;
    // A re-sign and a switch can both be on their way: whichever swaps first wins, and the other gives up (its `from`
    // isn't audible any more), so two versions never play and no element is orphaned. pump() then tries again.
    const wanted = () => wantedBy() && this.active === from;
    // The decoded play-through, if it's what plays (#658): the switch lines up with it and fades it out.
    const heard = this.media;
    const at = () => clampTime(heard.currentTime, entry.el.duration);
    const ready = () => entry.el.readyState >= HAVE_FUTURE_DATA || atEnd(entry.el, at());
    try {
      // The audible one plays on while this one seeks: try again if it moved too far meanwhile (or was seeked).
      for (let i = 0; i < 3 && !(inSync(entry.el.currentTime, at()) && ready()); i++) {
        await seekTo(entry.el, at());
        if (!wanted()) return false;
      }
    } catch {
      const code = entry.el.error?.code;
      this.release(entry);
      this.emit();
      if (wanted()) void this.failElement(entry.versionId, code);
      return false;
    }
    if (!wanted()) return false;

    // Past a shorter version's end: it waits at its end, paused, as if it had played to there.
    if (heard.paused || atEnd(entry.el, at())) {
      if (!inSync(entry.el.currentTime, at(), 0.01)) entry.el.currentTime = at();
      heard.pause();
      this.level(entry.el, 1, 0);
      this.makeActive(entry, from, false, heard);
      return true;
    }
    this.level(entry.el, 0, 0);
    try {
      await entry.el.play();
    } catch (e) {
      if (!wanted()) return false;
      if (e instanceof DOMException && e.name === "NotAllowedError") return this.swapOnPlayingElement(entry, from);
      const code = entry.el.error?.code;
      this.release(entry);
      void this.failElement(entry.versionId, code);
      return false;
    }
    if (!wanted()) {
      entry.el.pause();
      return false;
    }
    if (heard.paused) {
      // Paused while this one was starting.
      entry.el.pause();
      entry.el.currentTime = at();
      this.level(entry.el, 1, 0);
      this.makeActive(entry, from, false, heard);
      return true;
    }
    // Holds the lock (pump's `committing`) until the fade is over, so no other swap commits inside it.
    await this.makeActive(entry, from, true, heard);
    return true;
  }

  /**
   * Makes `entry` the audible one; with `fade`, cross-fades from `heard` (`from`'s element, or the decoded play-through,
   * which a version switch drops, ADR 0029 point 6) and stops it after.
   */
  private makeActive(entry: Entry, from: Entry, fade: boolean, heard: DeckMedia = from.el): Promise<void> {
    let faded: Promise<void> = Promise.resolve();
    const decoded = heard === this.decoded ? this.decoded : null;
    this.decodedAudible = false;
    this.active = entry;
    this.entries.set(entry.versionId, entry);
    this.recent = pushRecent(this.recent, entry.versionId);
    this.problem = null;
    const cut = !fade || !this.canFade(heard) || !this.canFade(entry.el);
    if (cut) {
      if (decoded) this.dropDecoded(decoded);
      this.finishSwap(from);
    } else {
      this.level(heard, 0, FADE_S);
      this.level(entry.el, 1, FADE_S);
      faded = new Promise((resolve) =>
        setTimeout(() => {
          if (decoded) this.dropDecoded(decoded);
          this.finishSwap(from);
          resolve();
        }, SWAP_LOCK_MS),
      );
    }
    if (from.versionId === entry.versionId) this.lastRefresh = Date.now();
    this.evict();
    this.emit();
    if (from.versionId !== entry.versionId) this.events().onSwitched?.(entry.versionId);
    return faded;
  }

  /** Puts the new element on screen and stops the old one (taking it out of the page would pause it anyway). */
  private finishSwap(from: Entry) {
    // Whatever is audible now goes on screen. Swaps hold the lock through their fade, so that's normally the element
    // just swapped in; this still leaves exactly one player if another swap ever got in during the fade.
    const shown = this.active;
    if (from !== shown) from.el.pause();
    const focused = document.activeElement === from.el;
    if (from.el.isConnected && from !== shown) {
      if (shown.el.isConnected) from.el.remove();
      else {
        shown.el.setAttribute("aria-label", from.el.getAttribute("aria-label") ?? "");
        from.el.replaceWith(shown.el);
      }
    } else if (!shown.el.isConnected) this.slot.append(shown.el);
    if (focused && from !== shown) shown.el.focus();
    // An element no longer held for its version (the old one after a re-sign): nothing else will use it.
    if (from !== shown && this.entries.get(from.versionId) !== from) this.release(from);
    this.emit();
  }

  /** iOS fallback: the listener's element is the one allowed to play, so it takes the new URL (the pre-#159 swap). */
  private async swapOnPlayingElement(entry: Entry, from: Entry): Promise<boolean> {
    const url = entry.el.currentSrc || entry.el.src;
    const time = this.media.currentTime;
    this.release(entry);
    if (this.entries.get(from.versionId) === from) this.entries.delete(from.versionId);
    from.versionId = entry.versionId;
    from.signedAt = entry.signedAt;
    this.entries.set(from.versionId, from);
    this.refreshing = true; // the old URL's error while it changes isn't a failure
    from.el.src = url;
    try {
      await when(from.el, "loadedmetadata", false);
    } catch {
      this.refreshing = false;
      if (this.active === from) void this.failElement(from.versionId, from.el.error?.code);
      return false;
    }
    this.refreshing = false;
    if (this.active !== from) return false; // the track changed meanwhile: the element plays that one now
    this.restoring = true;
    from.el.addEventListener("seeked", () => (this.restoring = false), { once: true });
    from.el.currentTime = clampTime(time, from.el.duration);
    // After a hand-over (#658) the element was silent: it takes over from the decoded play-through.
    if (this.decoded) {
      this.dropDecoded();
      this.level(from.el, 1, 0);
    }
    from.el.play().catch(() => {});
    this.recent = pushRecent(this.recent, from.versionId);
    this.evict();
    this.emit();
    this.events().onSwitched?.(from.versionId);
    return true;
  }

  /**
   * A fresh URL for the audible version, loaded alongside and cross-faded in (#72): no gap. `afterError`: it failed, so
   * storage confirms the file exists first (#38), and a fresh URL that fails too can only be the format.
   */
  private async refreshActive(afterError = false) {
    if (this.refreshing || this.destroyed) return;
    this.refreshing = true;
    this.lastRefresh = Date.now();
    const from = this.active;
    let freshUrl: string | null = null;
    try {
      const signed = await this.sign(from.versionId, afterError);
      freshUrl = signed.url;
      if (this.destroyed || this.active !== from) return;
      const entry = this.track(this.createAudio(signed.url), from.versionId, signed.signedAt);
      this.emit();
      try {
        await when(entry.el, "loadedmetadata", false);
      } catch {
        const code = entry.el.error?.code;
        this.release(entry);
        throw new FreshUrlFailed(code);
      }
      entry.ready = true;
      // One swap at a time: wait for a switch that holds the lock (it may commit, or be given up).
      while (this.committing && !this.destroyed) await this.swapDone;
      if (this.destroyed) {
        this.release(entry);
        return;
      }
      // A switch away meanwhile: keep the fresh element for this version if it's still kept, else drop it.
      if (this.active !== from) {
        if (this.entries.get(from.versionId) === from) {
          this.release(from);
          this.entries.set(from.versionId, entry);
        } else this.release(entry);
        return;
      }
      this.lastRefresh = Date.now();
      this.committing = true;
      let swapped = false;
      const swap = this.swapIn(entry, () => !this.destroyed && this.active === from);
      this.swapDone = swap;
      try {
        swapped = await swap;
      } finally {
        this.committing = false;
      }
      // Overtaken by a switch: the fresh element isn't used.
      if (!swapped && this.active !== entry && this.entries.get(entry.versionId) !== entry) this.release(entry);
    } catch (e) {
      console.error(e);
      // A refresh ahead of expiry (#72) that failed: the audible element still plays, for up to ~10 minutes. Leave it;
      // the next play or seek tries again, and so does its own error once the URL does expire.
      const audibleFailed = afterError || from.el.error !== null;
      if (!this.destroyed && this.active === from && audibleFailed) {
        if (e instanceof SignError) this.fail(from.versionId, problemFromSigning(e.status));
        else if (e instanceof FreshUrlFailed && afterError) this.fail(from.versionId, problemFromMediaError(e.code, 200, freshUrl !== null && (await canFetch(freshUrl))));
        else await this.failElement(from.versionId, e instanceof FreshUrlFailed ? e.code : from.el.error?.code);
      }
    } finally {
      this.refreshing = false;
      if (!this.destroyed) {
        this.emit();
        this.pump(); // a switch that waited for the lock
      }
    }
  }

  private canFade(el: DeckMedia) {
    return Boolean(this.routing?.fade(el)) || canSetVolume();
  }

  /** Sets an element's level now (`seconds` 0) or as a linear fade, scaled by the listener's volume (#105). */
  private level(el: DeckMedia, level: number, seconds: number) {
    const to = level * this.vol;
    this.fades.get(el)?.();
    if (seconds > 0) this.fadeEnds.set(el, performance.now() + seconds * 1000);
    else this.fadeEnds.delete(el);
    const node = this.routing?.fade(el);
    if (node) {
      const p = node.gain;
      const now = node.context.currentTime;
      p.cancelScheduledValues(now);
      p.setValueAtTime(p.value, now);
      if (seconds > 0) p.linearRampToValueAtTime(to, now + seconds);
      else p.setValueAtTime(to, now);
      return;
    }
    if (!canSetVolume()) return;
    if (seconds <= 0) {
      el.volume = to;
      return;
    }
    const from = el.volume;
    const start = performance.now();
    const timer = setInterval(() => {
      const v = fadeLevel(from, to, (performance.now() - start) / 1000, seconds);
      el.volume = v;
      if (v === to) stop();
    }, 4);
    const stop = () => {
      clearInterval(timer);
      this.fades.delete(el);
    };
    this.fades.set(el, stop);
  }
}
