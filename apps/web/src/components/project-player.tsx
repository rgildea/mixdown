"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { PlaybackDeck, type DeckEvents, type DeckSnapshot, type Signed } from "@/components/playback-deck";
import { JOINED, type JoinedDetail } from "@/components/decoded-media";
import { getPickedVersion, setPickedVersion, usePickedVersion } from "@/components/picked-version";
import { useLoudnessMatch, type MeterTap } from "@/components/use-loudness-match";
import { atTrackEnd, escapeHtml, STALE_MS } from "@/lib/deck-rules";

/**
 * The track after the one on screen (#432): what plays on, signed ahead so it starts the moment this one ends, and
 * decoded ahead so it joins on the sample (#658; its length decides whether it's decoded, ADR 0029 point 4).
 */
export type NextTrack = { trackId: string; versionId: string; title: string; number: string; href: string; durationMs: number | null };

/** The track on screen with a mix, from the server on every render of the page. */
export type PlayerTrack = {
  trackId: string;
  versionId: string;
  /** Signed by this render (ADR 0003): the first one starts the page's `<audio>`, a later one starts its track at once. */
  audioUrl: string;
  /** When the server signed `audioUrl` (Date.now()): a page restored by Back an hour later must not count it as fresh. */
  signedAt: number;
  /** The `<audio>`'s name until the player names it: "Play v2, Vocal up". */
  label: string;
  /** The version's stored length (ADR 0010): a decoded copy is cut to it, and a track over 20 minutes isn't decoded (#658). */
  durationMs: number | null;
  /** Null on a single and on the last track: play stops at its end. */
  next: NextTrack | null;
};

type Player = {
  deck: PlaybackDeck | null;
  snapshot: DeckSnapshot | null;
  /** Loudness matching (#91) and the live meter's tap (#191): the deck's elements live as long as the page. */
  unmatched: boolean;
  tap: MeterTap | null;
  /** The track player's version gains, dB by version id (null when matching doesn't apply). */
  setGains: (gains: Record<string, number> | null) => void;
  /** The track player's switch events (#159). */
  setEvents: (events: DeckEvents) => void;
  /** True while a comment is being written (#432, spike #609 mockup B): play stops at the end of the track. */
  setHolding: (holding: () => boolean) => void;
  /** Play stopped at the end of the track for a comment: Play goes on with this track. */
  held: NextTrack | null;
  /** Starts the next track now (Play after a stop for a comment, the lock screen's Next). */
  playOn: () => void;
};

const PlayerContext = createContext<Player | null>(null);

/** How long before the end of a track its next track's page is rendered ahead (#684): far more than a slow render. */
const PREFETCH_LEAD_S = 30;
/** A full prefetch keeps 5 minutes (staleTimes.static): after a replay, seek back or long pause it's made again. */
const PREFETCH_KEEP_MS = 4 * 60_000;
// "full" isn't in the documented options of router.prefetch, but it's what <Link prefetch={true}> does for a dynamic page.
const FULL_PREFETCH = { kind: "full" } as unknown as NonNullable<Parameters<ReturnType<typeof useRouter>["prefetch"]>[1]>;

/** The project page's player (#432): its deck, loudness matching and play-on. Only inside `ProjectPlayer`. */
export function useProjectPlayer(): Player {
  const p = useContext(PlayerContext);
  if (!p) throw new Error("useProjectPlayer: outside ProjectPlayer");
  return p;
}

const noDeck = () => () => {};

/**
 * One deck per project page (#432, ADR 0029 point 1), studio and review link. It sits above the track's player, so
 * changing `?track=` (Previous, Next, a click in the track list, play-on) keeps it: the audible `<audio>` takes the new
 * track's URL and carries on playing, or stays paused. A track with no mix on screen pauses it.
 *
 * Play-on: when the track on screen ends, the next track with a mix starts (from a URL signed ahead, so it needs no
 * round trip, which a locked iPhone wouldn't wait for) and the page follows it in place (`router.replace`, no scroll).
 * Not while a comment is being written: play stops at the end and says so, and Play goes on with the next track.
 *
 * Gapless (#658, ADR 0029 point 2): while a track plays, the deck decodes it and the next one, hands over to the decoded
 * copy on the sample, and joins the next track on the sample; the page follows each join in place (JOINED). A join it
 * can't make gaplessly (a track over 20 minutes, raw AAC, a failed decode) is the play-on above, with a short gap.
 */
export function ProjectPlayer({ track, children }: { track: PlayerTrack | null; children: React.ReactNode }) {
  const router = useRouter();
  const slotRef = useRef<HTMLDivElement>(null);
  // The first track with a mix renders the page's one `<audio>`, as raw HTML React never touches again: the deck owns
  // it (and the elements it adds) from hydration. A later render's URL would reload it and stop playback.
  const [first, setFirst] = useState(track);
  if (first === null && track) setFirst(track); // the page opened on a track with no mix
  const slotHtml = useMemo(() => (first ? audioHtml(first) : null), [first]);

  const events = useRef<DeckEvents>({});
  const holding = useRef<() => boolean>(() => false);
  const [deck, setDeck] = useState<PlaybackDeck | null>(null);
  useEffect(() => {
    const el = slotRef.current;
    if (!el || !first) return;
    // Re-adopts the slot's element if React runs this twice (Strict Mode): it's whichever one was audible.
    const d = new PlaybackDeck(el, first.trackId, first.versionId, clientTime(first.signedAt), () => events.current);
    d.canJoin = () => !holding.current();
    // Test hook: the e2e suite reads what's audible (an element, or the decoded play-through) from the deck.
    (window as Window & { __mixdownDeck?: PlaybackDeck }).__mixdownDeck = d;
    setDeck(d);
    return () => {
      d.destroy();
      setDeck(null);
    };
  }, [first]);
  useEffect(() => {
    if (!deck) return;
    // The comment box is what holds play at a track's end: re-check as it gets focus or text, not on the next tick.
    const changed = () => deck.holdChanged();
    for (const type of ["focusin", "focusout", "input"]) document.addEventListener(type, changed);
    return () => {
      for (const type of ["focusin", "focusout", "input"]) document.removeEventListener(type, changed);
    };
  }, [deck]);

  const snapshot: DeckSnapshot | null = useSyncExternalStore(
    deck?.subscribe ?? noDeck,
    () => deck?.getSnapshot() ?? null,
    () => null,
  );

  const [gains, setGainsState] = useState<Record<string, number> | null>(null);
  const setGains = useCallback((g: Record<string, number> | null) => setGainsState((prev) => (sameGains(prev, g) ? prev : g)), []);
  const { unmatched, tap } = useLoudnessMatch(deck, gains);

  // Another track on screen: the deck moves to it, playing on if it was playing. Play-on has already moved it.
  const trackId = track?.trackId ?? null;
  const trackRef = useRef(track);
  useEffect(() => {
    trackRef.current = track;
  });
  useEffect(() => {
    const t = trackRef.current;
    if (!deck) return;
    const audio = deck.getSnapshot().audio;
    if (!t) {
      audio.pause(); // a track with no mix (#629): nothing plays under it
      return;
    }
    if (t.trackId === deck.playingTrack) return;
    // Back to a track can open another version than the server's (#878): the deck signs that one itself.
    const p = getPickedVersion();
    if (p?.trackId === t.trackId && p.versionId !== t.versionId) void deck.startTrack(t.trackId, p.versionId, !audio.paused);
    else void deck.startTrack(t.trackId, t.versionId, !audio.paused, { url: t.audioUrl, signedAt: clientTime(t.signedAt) });
  }, [deck, trackId]);

  // What to decode for a gapless join (#658): the track on screen (the version on screen) and the next one. The server
  // names the version the page was opened on; one picked since is the player's to say (#878).
  const picked = usePickedVersion();
  useEffect(() => () => setPickedVersion(null), [trackId]); // another track opens on the server's version
  const onScreen = picked?.trackId === trackId ? picked : track;
  const versionId = onScreen?.versionId ?? null;
  const durationMs = onScreen?.durationMs ?? null;
  const next = track?.next ?? null;
  const nextVersion = next?.versionId ?? null;
  const nextDuration = next?.durationMs ?? null;
  useEffect(() => {
    if (!deck) return;
    const t = trackRef.current;
    deck.setTracks(
      t && versionId ? { trackId: t.trackId, versionId, durationMs } : null,
      t?.next && nextVersion ? { trackId: t.next.trackId, versionId: nextVersion, durationMs: nextDuration } : null,
    );
  }, [deck, trackId, versionId, durationMs, nextVersion, nextDuration]);

  // The next track's URL, signed ahead: the join needs no round trip. Signed again before it goes stale (a long pause,
  // a long track), since a locked iPhone won't wait for a fresh one at the join.
  const nextId = track?.next?.versionId ?? null;
  const signedNext = useRef<{ versionId: string; signed: Signed } | null>(null);
  const audible = snapshot?.audio ?? null;
  useEffect(() => {
    if (!deck || !nextId) return;
    let cancelled = false;
    let signing = false;
    const sign = () => {
      const have = signedNext.current;
      // Early, at half the stale age (25 min), checked every 5: the URL is never stale at a join.
      if (signing || (have?.versionId === nextId && Date.now() - have.signed.signedAt < STALE_MS / 2)) return;
      signing = true;
      deck.presign(nextId).then(
        (signed) => {
          if (!cancelled) signedNext.current = { versionId: nextId, signed };
        },
        (e) => console.error(e), // startTrack signs it again, and says why if that fails too
      ).finally(() => (signing = false));
    };
    sign();
    const timer = setInterval(sign, STALE_MS / 10);
    audible?.addEventListener("play", sign);
    return () => {
      cancelled = true;
      clearInterval(timer);
      audible?.removeEventListener("play", sign);
    };
  }, [deck, nextId, audible]);

  const prefetched = useRef<{ href: string; at: number } | null>(null);
  const [held, setHeld] = useState<NextTrack | null>(null);
  const goOn = useCallback(
    (next: NextTrack) => {
      if (!deck) return;
      setHeld(null);
      const s = signedNext.current?.versionId === next.versionId ? signedNext.current.signed : null;
      void deck.startTrack(next.trackId, next.versionId, true, s);
      router.replace(next.href, { scroll: false });
    },
    [deck, router],
  );
  const playOn = useCallback(() => {
    const next = trackRef.current?.next;
    if (next) goOn(next);
  }, [goOn]);

  // The end of the track on screen: play on, stop for a comment, or stop (a single, the last track).
  const audio = snapshot?.audio ?? null;
  useEffect(() => {
    if (!audio || !deck) return;
    const onEnded = () => {
      const t = trackRef.current;
      if (!t || t.trackId !== deck.playingTrack || deck.getSnapshot().audio !== audio) return;
      const what = atTrackEnd(t.next !== null, holding.current());
      if (what === "play-on") goOn(t.next!);
      else if (what === "hold") setHeld(t.next);
    };
    // Back into the track (a seek, Play from the start): the stop no longer stands.
    const onMove = () => setHeld(null);
    // A gapless join (#658): the deck already plays the next track; the page follows it in place, as play-on does.
    const onJoined = (e: Event) => {
      const t = trackRef.current;
      const { trackId: joined } = (e as CustomEvent<JoinedDetail>).detail;
      if (t?.next?.trackId === joined) router.replace(t.next.href, { scroll: false });
    };
    // Near the end, the next track's page is rendered ahead (#684), so the details change with the audio at the join or
    // play-on, not a server round trip later. A plain prefetch of a dynamic page fetches no data; "full" does, and it
    // keeps for 5 minutes (staleTimes.static), so it's made late, not when the next track is decoded, and again if older.
    const onTime = () => {
      const t = trackRef.current;
      if (!t?.next || t.trackId !== deck.playingTrack) return;
      // Unknown while a new source loads (a row, Previous, Next): that's no end, it's the start.
      if (!Number.isFinite(audio.duration) || audio.duration - audio.currentTime > PREFETCH_LEAD_S) return;
      const had = prefetched.current;
      if (had?.href === t.next.href && Date.now() - had.at < PREFETCH_KEEP_MS) return;
      prefetched.current = { href: t.next.href, at: Date.now() };
      router.prefetch(t.next.href, FULL_PREFETCH);
    };
    audio.addEventListener(JOINED, onJoined);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("seeking", onMove);
    audio.addEventListener("play", onMove);
    return () => {
      audio.removeEventListener(JOINED, onJoined);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("seeking", onMove);
      audio.removeEventListener("play", onMove);
    };
  }, [audio, deck, goOn, router]);
  // Another track on screen: a stop for the last one doesn't carry over.
  const [heldFor, setHeldFor] = useState(trackId);
  if (heldFor !== trackId) {
    setHeldFor(trackId);
    setHeld(null);
  }

  const value = useMemo<Player>(
    () => ({
      deck,
      snapshot,
      unmatched,
      tap,
      setGains,
      setEvents: (e) => void (events.current = e),
      setHolding: (h) => void (holding.current = h),
      held,
      playOn,
    }),
    [deck, snapshot, unmatched, tap, setGains, held, playOn],
  );
  return (
    <PlayerContext.Provider value={value}>
      {slotHtml !== null && <div ref={slotRef} className="hidden" dangerouslySetInnerHTML={{ __html: slotHtml }} />}
      {children}
    </PlayerContext.Provider>
  );
}

function audioHtml(t: PlayerTrack) {
  return (
    `<audio preload="metadata" crossorigin="anonymous" class="w-full" src="${escapeHtml(t.audioUrl)}" aria-label="${escapeHtml(t.label)}">` +
    "Your browser can&#39;t play this file.</audio>"
  );
}

/** The server's sign time on this browser's clock: a clock running behind the server's must not see the URL as signed in the future, and so fresh past its expiry. */
function clientTime(serverSignedAt: number) {
  return Math.min(serverSignedAt, Date.now());
}

function sameGains(a: Record<string, number> | null, b: Record<string, number> | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}
