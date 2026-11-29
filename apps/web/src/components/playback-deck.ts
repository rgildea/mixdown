import "client-only";
import { canRetry, clampTime, FADE_S, fadeLevel, inSync, isStale, pushRecent, versionsToKeep } from "@/lib/deck-rules";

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
  /** The element on screen and audible: the native controls, the waveform and the playhead follow it. */
  audio: HTMLAudioElement;
  /** The version `audio` plays. During a switch it still names the old one, so the caller can hold off posting. */
  loaded: string;
  /** Its audio failed and a fresh URL didn't help: the listener has to reload. */
  failed: boolean;
  /** Every element the deck holds, the audible one included (loudness matching routes each one). */
  elements: readonly HTMLAudioElement[];
};

export type DeckEvents = {
  /** A picked version's URL couldn't be signed: the deck went back to `heldId`, so the picker should too. */
  onSwitchFailed?: (heldId: string) => void;
  /** A picked version is now the one playing, at the carried time. */
  onSwitched?: (versionId: string) => void;
};

const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;
/** How long a seek waits for enough data to play from before it goes ahead anyway (play() waits for the rest). */
const CANPLAY_WAIT_MS = 3_000;

/** Resolves on the first of `ok` (or at once when `already`), rejects on the element's "error". */
function when(el: HTMLAudioElement, ok: string, already: boolean, timeoutMs?: number): Promise<void> {
  if (el.error) return Promise.reject(el.error);
  if (already) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => () => {
      el.removeEventListener(ok, onOk);
      el.removeEventListener("error", onError);
      clearTimeout(timer);
      fn();
    };
    const onOk = done(resolve);
    const onError = done(() => reject(el.error ?? new Error("audio error")));
    const timer = timeoutMs === undefined ? undefined : setTimeout(onOk, timeoutMs);
    el.addEventListener(ok, onOk);
    el.addEventListener("error", onError);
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
function canSetVolume() {
  if (volumeWorks === null) {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    volumeWorks = probe.volume === 0.5;
  }
  return volumeWorks;
}

/**
 * The player's audio (#159): one `<audio>` per version the page has played, so a switch never waits in silence.
 *
 * Picking a version loads it on its own element, off screen, while the current one keeps playing. Once it has data at
 * the current time, it starts and the two cross-fade over FADE_S; then it takes the old one's place on screen (the
 * native controls, waveform and playhead follow it). Until then the old one plays on, so the playhead never shows 0:00.
 * Going back to a version heard before reuses its element and its buffered audio: no new request unless its URL is
 * about to expire. Only the KEEP most recently heard are kept; the rest are released. Paused stays paused.
 *
 * Expiring URLs (#72): the page's first URL is the server-rendered element's. When the audible one is about to expire
 * (on play or seek) or fails to load, a fresh URL loads on a new element and cross-fades in the same way, so a re-sign
 * mid-song has no gap either. A fresh URL that fails too, or a second failure within RETRY_GAP_MS, sets `failed`.
 *
 * A browser that won't start an element the listener never pressed play on (iOS may refuse) gets today's swap
 * instead: the new URL goes on the element that's playing, which carries the time over once it loads.
 *
 * Fades go through `fadeNode` (loudness matching's per-element GainNode, once it routes an element) or the element's
 * `volume`. Where neither works (iOS without Web Audio) the swap is a hard cut, never two versions at once.
 */
export class PlaybackDeck {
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
  private failed = false;
  private destroyed = false;
  private listeners = new Set<() => void>();
  private snapshot: DeckSnapshot;
  private fades = new Map<HTMLAudioElement, () => void>();
  /** True while the deck moves the audible element's playhead itself, so the caller can ignore that seek. */
  restoring = false;
  private fadeNode: ((el: HTMLAudioElement) => GainNode | undefined) | null = null;

  /**
   * @param slot holds the server-rendered `<audio>` for `versionId`; switched-in elements take its place there.
   * @param events read on each use, so the caller can pass fresh callbacks every render.
   */
  constructor(
    private slot: HTMLElement,
    versionId: string,
    private events: () => DeckEvents,
  ) {
    const el = slot.querySelector("audio");
    if (!el) throw new Error("PlaybackDeck: no <audio> in the slot");
    this.active = this.track(el, versionId, Date.now());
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

  /** Where a press counts as the gesture that starts loudness matching's audio (#91). */
  get scope(): Element {
    return this.slot.closest("[data-player]") ?? this.slot;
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

  /** Set by loudness matching: an element's own fade GainNode, once it plays through Web Audio (null to stop). */
  setFadeNode(fn: ((el: HTMLAudioElement) => GainNode | undefined) | null) {
    this.fadeNode = fn;
  }

  /** Puts `versionId` on: at once for one the page holds ready, else once it has loaded. */
  switchTo(versionId: string) {
    if (this.destroyed || versionId === this.target) return;
    const back = this.target;
    this.target = versionId;
    this.emit();
    if (versionId === this.active.versionId) return; // back to the one playing: the switch in progress is dropped
    void this.load(versionId, back);
    this.pump();
  }

  destroy() {
    this.destroyed = true;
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

  private emit() {
    this.snapshot = this.makeSnapshot();
    for (const l of this.listeners) l();
  }

  private makeSnapshot(): DeckSnapshot {
    const elements = [...this.entries.values()].map((e) => e.el);
    if (!elements.includes(this.active.el)) elements.push(this.active.el);
    return { audio: this.active.el, loaded: this.active.versionId, failed: this.failed, elements };
  }

  private async sign(versionId: string): Promise<{ url: string; signedAt: number }> {
    const res = await fetch(`/api/mixes/${versionId}/playback`, { cache: "no-store" });
    if (!res.ok) throw new Error(`playback URL: ${res.status}`);
    const { url } = (await res.json()) as { url: string };
    return { url: new URL(url, document.baseURI).href, signedAt: Date.now() };
  }

  private createAudio(url: string) {
    const el = document.createElement("audio");
    // CORS on every song (ADR 0003, #91): Web Audio gets only silence from a cross-origin file fetched without it.
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    el.controls = true;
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
    if (canRetry(this.lastRefresh, Date.now())) void this.refreshActive();
    else this.fail();
  }

  private fail() {
    this.failed = true;
    this.emit();
  }

  private release(entry: Entry) {
    entry.off();
    this.fades.get(entry.el)?.();
    entry.el.pause();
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
  private load(versionId: string, back: string) {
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
          if (!this.destroyed && this.target === versionId) this.switchFailed(back);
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
        this.release(entry);
        // The picked version's audio won't load: say so (the one playing carries on meanwhile).
        if (!this.destroyed && this.target === versionId) this.fail();
        this.emit();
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

  /** A picked version couldn't be signed: back to `back` if it's still on its way or playing, else to what's playing. */
  private switchFailed(back: string) {
    this.target = back === this.active.versionId || this.loading.has(back) ? back : this.active.versionId;
    this.emit();
    this.events().onSwitchFailed?.(this.target);
    this.pump();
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
      this.release(entry);
      if (wanted()) this.fail();
      this.emit();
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
      this.release(entry);
      this.fail();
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
    this.failed = false;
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
      this.fail();
      return false;
    }
    this.refreshing = false;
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

  /** A fresh URL for the audible version, loaded alongside and cross-faded in (#72): no gap. */
  private async refreshActive() {
    if (this.refreshing || this.destroyed) return;
    this.refreshing = true;
    this.lastRefresh = Date.now();
    const from = this.active;
    try {
      const signed = await this.sign(from.versionId);
      if (this.destroyed || this.active !== from) return;
      const entry = this.track(this.createAudio(signed.url), from.versionId, signed.signedAt);
      this.emit();
      try {
        await when(entry.el, "loadedmetadata", false);
      } catch {
        this.release(entry);
        throw new Error("fresh URL failed too");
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
      if (!this.destroyed && this.active === from) this.fail();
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

  /** Sets an element's level now (`seconds` 0) or as a linear fade. */
  private level(el: HTMLAudioElement, to: number, seconds: number) {
    this.fades.get(el)?.();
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
