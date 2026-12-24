import "client-only";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cx } from "@/components/ui";
import { LoopIcon } from "@/components/loop-icon";
import type { PlaybackDeck } from "@/components/playback-deck";
import { formatTimecode } from "@/lib/comment-rules";
import type { DeckMedia } from "@/components/decoded-media";

/** Previous or Next track (#105, #226): its title (for the label) and where it opens. */
export type TrackLink = { title: string; href: string };

/** The listener's volume, remembered per browser (desktop only: a phone's buttons set it). */
const VOLUME_KEY = "mixdown:volume";

/** The audible element's time and length, both in ms, to the whole second (length null until known). */
export type MediaTime = { timeMs: number; durationMs: number | null };

const MEDIA_EVENTS = ["play", "pause", "ended", "timeupdate", "seeking", "seeked", "durationchange", "loadedmetadata", "emptied"];

function useMediaEvents<T>(audio: DeckMedia | null, read: (a: DeckMedia) => T, initial: T, same: (a: T, b: T) => boolean): T {
  const [state, setState] = useState<T>(initial);
  const readRef = useRef(read);
  const sameRef = useRef(same);
  useEffect(() => {
    readRef.current = read;
    sameRef.current = same;
  });
  useEffect(() => {
    if (!audio) return;
    // Only a change re-renders: the time moves on every timeupdate, but what's shown changes once a second.
    const update = () => {
      const next = readRef.current(audio);
      setState((prev) => (sameRef.current(prev, next) ? prev : next));
    };
    update();
    for (const e of MEDIA_EVENTS) audio.addEventListener(e, update);
    return () => {
      for (const e of MEDIA_EVENTS) audio.removeEventListener(e, update);
    };
  }, [audio]);
  return state;
}

/** Whether the audible element is playing. A switch hands over a new element in the same state. */
export function usePlaying(audio: DeckMedia | null): boolean {
  return useMediaEvents(audio, (a) => !a.paused && !a.ended, false, (a, b) => a === b);
}

/**
 * The audible element's time and length, to the second. Only the leaves that show them use it (the time readouts, the
 * seek slider, the lock screen), so the player around them doesn't re-render as the audio plays (the playhead itself
 * moves without React).
 */
export function useMediaTime(audio: DeckMedia | null, fallbackDurationMs: number | null): MediaTime {
  const t = useMediaEvents(
    audio,
    (a) => {
      const d = a.duration;
      return { timeMs: Math.floor(a.currentTime) * 1000, durationMs: Number.isFinite(d) && d > 0 ? Math.round(d * 1000) : null };
    },
    { timeMs: 0, durationMs: null } as MediaTime,
    (a, b) => a.timeMs === b.timeMs && a.durationMs === b.durationMs,
  );
  return { timeMs: t.timeMs, durationMs: t.durationMs ?? fallbackDurationMs };
}

/** Plays or pauses. From a press, so it counts as the gesture browsers want (and loudness matching's, #91). */
export function togglePlay(audio: DeckMedia | null) {
  if (!audio) return;
  if (audio.paused || audio.ended) audio.play().catch(() => {});
  else audio.pause();
}

/** Moves the playhead to `seconds`, within the mix. */
export function seekTo(audio: DeckMedia | null, seconds: number) {
  if (!audio) return;
  const end = Number.isFinite(audio.duration) ? audio.duration : Infinity;
  audio.currentTime = Math.min(end, Math.max(0, seconds));
}

/** Moves the playhead by `deltaS` seconds, within the mix. */
export function skip(audio: DeckMedia | null, deltaS: number) {
  if (!audio) return;
  const end = Number.isFinite(audio.duration) ? audio.duration : Infinity;
  audio.currentTime = Math.min(end, Math.max(0, audio.currentTime + deltaS));
}

// The volume as a tiny store, like Match loudness's switch: storage can be blocked, so it's kept in memory too.
let memoryVolume: number | null = null;
const volumeListeners = new Set<() => void>();
function readVolume(): number {
  if (memoryVolume !== null) return memoryVolume;
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const v = Number(raw);
    return raw !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  } catch {
    return 1;
  }
}
function writeVolume(v: number) {
  memoryVolume = v;
  try {
    localStorage.setItem(VOLUME_KEY, String(v));
  } catch {}
  volumeListeners.forEach((l) => l());
}
/** Below Tailwind's `sm`, where the volume controls are hidden. */
const NARROW = "(max-width: 639px)";
function readNarrow() {
  return window.matchMedia(NARROW).matches;
}
function subscribeNarrow(onChange: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function subscribeVolume(onChange: () => void) {
  volumeListeners.add(onChange);
  return () => void volumeListeners.delete(onChange);
}

const PlayIcon = () => (
  <svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M3.5 1.5v11l9-5.5z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true">
    <rect x="3" y="2" width="3" height="10" rx=".5" fill="currentColor" />
    <rect x="8" y="2" width="3" height="10" rx=".5" fill="currentColor" />
  </svg>
);
// The traditional skip icons (#226): a bar with a triangle pointing at it.
const PrevIcon = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.5" y="3" width="1.8" height="10" rx=".4" fill="currentColor" />
    <path d="M13.5 3v10L5.5 8z" fill="currentColor" />
  </svg>
);
const NextIcon = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="11.7" y="3" width="1.8" height="10" rx=".4" fill="currentColor" />
    <path d="M2.5 3v10l8-5z" fill="currentColor" />
  </svg>
);
const VolumeIcon = ({ muted }: { muted: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
    {muted ? (
      <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    ) : (
      <path d="M11 5.5a3.5 3.5 0 010 5M12.5 3.5a6 6 0 010 9" stroke="currentColor" fill="none" strokeWidth="1.3" />
    )}
  </svg>
);

const roundButton = "inline-flex shrink-0 items-center justify-center rounded-full transition-colors duration-[120ms]";
/** Play is 44 px everywhere; Previous / Next and Loop are 32 px on a phone, side by side, so Match fits beside them at 390 px. */
const playSize = "size-control-lg";
const skipSize = "size-control-lg max-sm:size-8";

/**
 * Previous or Next: opens that track in place (#432), and the page's deck carries playback into it (or stays paused).
 * The page stays where it is.
 */
function SkipTrack({ dir, track }: { dir: "prev" | "next"; track: TrackLink | null }) {
  const name = dir === "prev" ? "Previous track" : "Next track";
  const icon = dir === "prev" ? <PrevIcon /> : <NextIcon />;
  if (!track) {
    // At the first or last track: there but off, so Play never moves.
    return (
      <button type="button" disabled aria-label={name} className={cx(roundButton, skipSize, "text-faint")}>
        {icon}
      </button>
    );
  }
  return (
    <Link
      href={track.href}
      aria-label={`${name}: ${track.title}`}
      title={`${name}: ${track.title}`}
      scroll={false}
      data-testid={`${dir}-track`}
      className={cx(roundButton, skipSize, "text-foreground hover:bg-surface-raised")}
    >
      {icon}
    </Link>
  );
}

/** Loop on the transport (#548): `on` while it loops; `range` is the marked range ("0:42–0:58"), null without one. */
export type LoopControl = { on: boolean; range: string | null; onToggle: () => void };

/**
 * Loops the marked range (#548). On, it's filled and ringed as well as amber, so colour isn't the only sign. Without a
 * range it's off by `aria-disabled`, not `disabled`: Escape clears the range, and focus on the button must survive that.
 */
function LoopButton({ loop }: { loop: LoopControl }) {
  const off = loop.range === null;
  return (
    <button
      type="button"
      aria-label="Loop"
      aria-pressed={loop.on}
      aria-disabled={off}
      title={off ? "Drag on the waveform to mark a range to loop" : `Loop ${loop.range}`}
      onClick={() => !off && loop.onToggle()}
      data-testid="loop"
      className={cx(
        roundButton,
        "size-control max-sm:size-8",
        off ? "cursor-default text-faint" : "cursor-pointer",
        !off && (loop.on ? "bg-accent-surface text-accent-text ring-1 ring-accent-line ring-inset" : "text-foreground hover:bg-surface-raised"),
      )}
    >
      <LoopIcon />
    </button>
  );
}

/** The time beside Play on desktop, or in the waveform's corner on a phone (mockup 105-b). */
export function TimeReadout({
  audio,
  fallbackDurationMs,
  className,
}: {
  audio: DeckMedia | null;
  fallbackDurationMs: number | null;
  className?: string;
}) {
  const { timeMs, durationMs } = useMediaTime(audio, fallbackDurationMs);
  return (
    <span className={cx("font-mono text-sm text-muted tabular-nums", className)} data-testid="player-time">
      <span className="font-medium text-foreground">{formatTimecode(timeMs)}</span>
      {durationMs !== null && ` / ${formatTimecode(durationMs)}`}
    </span>
  );
}

/**
 * The player's own transport (#105 B, the transport row of #226), replacing the browser's audio bar: Previous / Play /
 * Next (44 px) on an album, Play alone on a single; Loop (#548); the time beside them (desktop; on a phone it's in the waveform's
 * corner); a volume slider (desktop: a phone's buttons set its volume, and iOS ignores a page's); and `trailing` (Match
 * loudness) at the end of the row. Seeking is on the waveform, which is also the keyboard's slider.
 */
export function Transport({
  audio,
  deck,
  playing,
  durationMs,
  label,
  tracks,
  trailing,
  failed = false,
  onPlay,
  loop,
}: {
  audio: DeckMedia | null;
  deck: PlaybackDeck | null;
  playing: boolean;
  /** The stored length, until the element knows its own. */
  durationMs: number | null;
  /** What's playing, for Play's name: "v2, Vocal up". */
  label: string;
  /** An album's neighbours (null at either end); undefined on a single, which has no Previous / Next. */
  tracks?: { prev: TrackLink | null; next: TrackLink | null };
  trailing?: ReactNode;
  /** The version can't play (#38): Play, the time and volume stay where they are, faded and out of reach (inert). Previous /
   * Next and Match still work. */
  failed?: boolean;
  /** Play does this instead of playing the element (#432: after a stop for a comment, Play goes on with the next track). */
  onPlay?: () => void;
  loop: LoopControl;
}) {
  const off = cx("transition-opacity", failed && "opacity-40");
  // The saved volume (the server has no localStorage: full volume until hydrated).
  const volume = useSyncExternalStore(subscribeVolume, readVolume, () => 1);
  const [beforeMute, setBeforeMute] = useState(1);
  // Below `sm` the slider and Mute are hidden and the phone's buttons set the level: a volume saved in a wider view
  // (a phone in landscape, a narrowed window) mustn't leave it quiet or muted with no control to undo it.
  const narrow = useSyncExternalStore(subscribeNarrow, readNarrow, () => false);
  useEffect(() => {
    deck?.setVolume(narrow ? 1 : volume);
  }, [deck, volume, narrow]);
  const setVolume = writeVolume;

  return (
    // Wraps only where the screen is too narrow for Match beside the buttons (under ~390 px): Match's readout has one
    // width for every version (#311), so whether it wraps depends on the screen, never on the version.
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 max-sm:gap-x-1" data-testid="transport">
      <div className="flex items-center gap-1.5 max-sm:gap-0">
        {tracks && <SkipTrack dir="prev" track={tracks.prev} />}
        <span inert={failed} className={cx("inline-flex", off)} data-testid="player-controls">
          <button
            type="button"
            onClick={() => (onPlay && !playing ? onPlay() : togglePlay(audio))}
            disabled={!audio}
            aria-label={`${playing ? "Pause" : "Play"} ${label}`}
            data-testid="play-pause"
            className={cx(roundButton, playSize, "cursor-pointer bg-foreground text-background hover:opacity-90 disabled:cursor-default")}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        </span>
        {tracks && <SkipTrack dir="next" track={tracks.next} />}
        <span inert={failed} className={cx("inline-flex", off)}>
          <LoopButton loop={loop} />
        </span>
        <TimeReadout audio={audio} fallbackDurationMs={durationMs} className={cx("ml-2 max-sm:hidden", off)} />
      </div>
      <div className="ml-auto flex items-center gap-5">
        <div inert={failed} className={cx("flex items-center gap-2 text-muted max-sm:hidden", off)}>
          <button
            type="button"
            onClick={() => {
              if (volume > 0) {
                setBeforeMute(volume);
                setVolume(0);
              } else setVolume(beforeMute || 1);
            }}
            aria-label={volume > 0 ? "Mute" : "Unmute"}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-control hover:bg-surface-raised hover:text-foreground"
          >
            <VolumeIcon muted={volume === 0} />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.currentTarget.value))}
            aria-label="Volume"
            aria-valuetext={`${Math.round(volume * 100)}%`}
            className="h-1 w-20 cursor-pointer accent-foreground"
          />
        </div>
        {trailing}
      </div>
    </div>
  );
}

/**
 * Lock-screen and headset controls (#105) via the Media Session API: the track and project names, play/pause, seeking,
 * and Previous / Next track on an album. Where the browser has no Media Session, nothing happens.
 */
export function MediaSession({
  audio,
  playing,
  durationMs: fallbackDurationMs,
  title,
  artist,
  album,
  tracks,
  onNext,
  onPlay,
}: {
  audio: DeckMedia | null;
  playing: boolean;
  durationMs: number | null;
  title: string;
  artist: string;
  album: string;
  tracks?: { prev: TrackLink | null; next: TrackLink | null };
  /** Next track, at once (#432): the page's deck starts it from a URL signed ahead. */
  onNext?: () => void;
  /** Play does this instead (#432: after a stop for a comment, it goes on with the next track). */
  onPlay?: () => void;
}) {
  const router = useRouter();
  const prev = tracks?.prev?.href ?? null;
  const next = tracks?.next?.href ?? null;
  const audioRef = useRef(audio);
  const onNextRef = useRef(onNext);
  const onPlayRef = useRef(onPlay);
  useEffect(() => {
    audioRef.current = audio;
    onNextRef.current = onNext;
    onPlayRef.current = onPlay;
  });

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title, artist, album, artwork: [{ src: "/apple-icon.png", sizes: "180x180", type: "image/png" }] });
    // The page's deck carries playback into the track it opens (#432).
    const go = (href: string | null) => () => {
      if (href) router.push(href, { scroll: false });
    };
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => (onPlayRef.current ? onPlayRef.current() : audioRef.current?.play().catch(() => {}))],
      ["pause", () => audioRef.current?.pause()],
      ["seekbackward", (d) => skip(audioRef.current, -(d.seekOffset ?? 10))],
      ["seekforward", (d) => skip(audioRef.current, d.seekOffset ?? 10)],
      [
        "seekto",
        (d) => {
          if (typeof d.seekTime === "number") seekTo(audioRef.current, d.seekTime);
        },
      ],
      ["previoustrack", prev ? go(prev) : null],
      ["nexttrack", next ? () => (onNextRef.current ? onNextRef.current() : go(next)()) : null],
    ];
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn);
      } catch {} // an action this browser doesn't know
    }
    return () => {
      for (const [action] of handlers) {
        try {
          ms.setActionHandler(action, null);
        } catch {}
      }
      ms.metadata = null;
    };
  }, [title, artist, album, prev, next, router]);

  // Play state and position, for the lock screen's scrubber. Its own component, so the time re-renders only it.
  const { timeMs, durationMs } = useMediaTime(audio, fallbackDurationMs);
  const second = timeMs / 1000;
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing]);
  useEffect(() => {
    if (!("mediaSession" in navigator) || durationMs === null || !navigator.mediaSession.setPositionState) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: durationMs / 1000,
        position: Math.min(durationMs / 1000, second),
        playbackRate: 1,
      });
    } catch {}
  }, [second, durationMs]);
  return null;
}
