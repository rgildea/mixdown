import "client-only";
import { canRetry, clampTime, FADE_S, fadeLevel, inSync, isStale, pushRecent, versionsToKeep } from "@/lib/deck-rules";
import { needsCheck, problemFromMediaError, problemFromSigning, type PlaybackProblem } from "@/lib/playback-problem-rules";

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
  /** The element audible: the transport, the waveform and the playhead follow it. */
  audio: HTMLAudioElement;
  /** The version `audio` plays. During a switch it still names the old one, so the caller can hold off posting. */
  loaded: string;
  /**
   * The version on screen can't play (#38), and why: a fresh URL didn't help, its URL couldn't be signed, its file is
   * missing or the browser can't decode it. Nothing plays meanwhile; `retry()` tries again.
   */
  problem: { versionId: string; kind: PlaybackProblem } | null;
  /** Every element the deck holds, the audible one included (loudness matching routes each one). */
  elements: readonly HTMLAudioElement[];
};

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
  private fades = new Map<HTMLAudioElement, () => void>();
  /** True while the deck moves the audible element's playhead itself, so the caller can ignore that seek. */
  restoring = false;
  private fadeNode: ((el: HTMLAudioElement) => GainNode | undefined) | null = null;
  /** The listener's volume (#105, the transport's slider): every level the deck sets is scaled by it. */
  private vol = 1;
  /** When each element's running fade ends (performance.now()), so a volume change waits for it. */
  private fadeEnds = new Map<HTMLAudioElement, number>();
  private volumeTimer: ReturnType<typeof setTimeout> | undefined;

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

  /** The version an element holds (an element keeps its version, except after the iOS fallback swap). */
  versionOf(el: HTMLAudioElement): string | undefined {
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
    const el = this.active.el;
    const left = (this.fadeEnds.get(el) ?? 0) - performance.now();
    if (left > 0) {
      clearTimeout(this.volumeTimer);
      this.volumeTimer = setTimeout(() => !this.destroyed && this.active.el === el && this.level(el, 1, 0), left + 10);
    } else this.level(el, 1, 0);
  }

  /** Set by loudness matching: an element's own fade GainNode, once it plays through Web Audio (null to stop). */
  setFadeNode(fn: ((el: HTMLAudioElement) => GainNode | undefined) | null) {
    this.fadeNode = fn;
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

  /**
   * `startTrack`'s swap: the audible element takes the new track's URL; every other element is the old track's. With no
   * URL (signing failed) it's emptied, its entry stale so the next try signs again.
   */
  private put(versionId: string, signed: Signed | null, play: boolean) {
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
    const elements = [...this.entries.values()].map((e) => e.el);
    if (!elements.includes(this.active.el)) elements.push(this.active.el);
    return { audio: this.active.el, loaded: this.active.versionId, problem: this.problem, elements };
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
    el.addEventListener("play", onPlay);
    el.addEventListener("seeking", onSeeking);
    el.addEventListener("error", onError);
    entry.off = () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("seeking", onSeeking);
      el.removeEventListener("error", onError);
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
    this.active.el.pause();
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
    const at = () => clampTime(from.el.currentTime, entry.el.duration);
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
    if (from.el.paused || atEnd(entry.el, at())) {
      if (!inSync(entry.el.currentTime, at(), 0.01)) entry.el.currentTime = at();
      this.level(entry.el, 1, 0);
      this.makeActive(entry, from, false);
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
    if (from.el.paused) {
      // Paused while this one was starting.
      entry.el.pause();
      entry.el.currentTime = at();
      this.level(entry.el, 1, 0);
      this.makeActive(entry, from, false);
      return true;
    }
    // Holds the lock (pump's `committing`) until the fade is over, so no other swap commits inside it.
    await this.makeActive(entry, from, true);
    return true;
  }

  /** Makes `entry` the audible one; with `fade`, cross-fades from `from` and stops it after. */
  private makeActive(entry: Entry, from: Entry, fade: boolean): Promise<void> {
    let faded: Promise<void> = Promise.resolve();
    this.active = entry;
    this.entries.set(entry.versionId, entry);
    this.recent = pushRecent(this.recent, entry.versionId);
    this.problem = null;
    const cut = !fade || !this.canFade(from.el) || !this.canFade(entry.el);
    if (cut) this.finishSwap(from);
    else {
      this.level(from.el, 0, FADE_S);
      this.level(entry.el, 1, FADE_S);
      faded = new Promise((resolve) =>
        setTimeout(() => {
          this.finishSwap(from);
          resolve();
        }, FADE_S * 1000 + 15),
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
    const time = from.el.currentTime;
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

  private canFade(el: HTMLAudioElement) {
    return Boolean(this.fadeNode?.(el)) || canSetVolume();
  }

  /** Sets an element's level now (`seconds` 0) or as a linear fade, scaled by the listener's volume (#105). */
  private level(el: HTMLAudioElement, level: number, seconds: number) {
    const to = level * this.vol;
    this.fades.get(el)?.();
    if (seconds > 0) this.fadeEnds.set(el, performance.now() + seconds * 1000);
    else this.fadeEnds.delete(el);
    const node = this.fadeNode?.(el);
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
