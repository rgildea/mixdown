import "client-only";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cx } from "@/components/ui";
import type { PlaybackDeck } from "@/components/playback-deck";
import { formatTimecode } from "@/lib/comment-rules";

/** Previous or Next track (#105, #226): its title (for the label) and where it opens. */
export type TrackLink = { title: string; href: string };

/** Set when Previous or Next is pressed while playing: the next track's player starts playing as it opens. */
const AUTOPLAY_KEY = "mixdown:autoplay";

/**
 * Opening another track while one plays: the next track's player starts as it opens, as Previous / Next do. For a
 * track link outside the player (the review sheet, #626), which can't see the player's state: pass nothing, and it asks
 * the page's own `<audio>` elements.
 */
export function carryPlayback(playing?: boolean) {
  const on = playing ?? Array.from(document.querySelectorAll("audio")).some((a) => !a.paused);
  if (!on) return;
  try {
    sessionStorage.setItem(AUTOPLAY_KEY, "1");
  } catch {}
}

/**
 * A plain click on a track link: the track opens in this tab. A Cmd/Ctrl/Shift/Alt or middle click opens it elsewhere,
 * so this tab must not keep the flag for its next player (#628 review).
 */
export function opensHere(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
/** The listener's volume, remembered per browser (desktop only: a phone's buttons set it). */
const VOLUME_KEY = "mixdown:volume";

/** The audible element's time and length, both in ms, to the whole second (length null until known). */
export type MediaTime = { timeMs: number; durationMs: number | null };

const MEDIA_EVENTS = ["play", "pause", "ended", "timeupdate", "seeking", "seeked", "durationchange", "loadedmetadata", "emptied"];

function useMediaEvents<T>(audio: HTMLAudioElement | null, read: (a: HTMLAudioElement) => T, initial: T, same: (a: T, b: T) => boolean): T {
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
export function usePlaying(audio: HTMLAudioElement | null): boolean {
  return useMediaEvents(audio, (a) => !a.paused && !a.ended, false, (a, b) => a === b);
}

/**
 * The audible element's time and length, to the second. Only the leaves that show them use it (the time readouts, the
 * seek slider, the lock screen), so the player around them doesn't re-render as the audio plays (the playhead itself
 * moves without React).
 */
export function useMediaTime(audio: HTMLAudioElement | null, fallbackDurationMs: number | null): MediaTime {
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
export function togglePlay(audio: HTMLAudioElement | null) {
  if (!audio) return;
  if (audio.paused || audio.ended) audio.play().catch(() => {});
  else audio.pause();
}

/** Moves the playhead to `seconds`, within the mix. */
export function seekTo(audio: HTMLAudioElement | null, seconds: number) {
  if (!audio) return;
  const end = Number.isFinite(audio.duration) ? audio.duration : Infinity;
  audio.currentTime = Math.min(end, Math.max(0, seconds));
}

/** Moves the playhead by `deltaS` seconds, within the mix. */
export function skip(audio: HTMLAudioElement | null, deltaS: number) {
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
/** Play is 44 px everywhere; Previous / Next are 36 px on a phone, so Match fits beside them at 390 px. */
const playSize = "size-control-lg";
const skipSize = "size-control-lg max-sm:size-control";

function SkipTrack({ dir, track, playing }: { dir: "prev" | "next"; track: TrackLink | null; playing: boolean }) {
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
      data-testid={`${dir}-track`}
      onClick={(e) => {
        if (opensHere(e)) carryPlayback(playing);
      }}
      className={cx(roundButton, skipSize, "text-foreground hover:bg-surface-raised")}
    >
      {icon}
    </Link>
  );
}

/** The time beside Play on desktop, or in the waveform's corner on a phone (mockup 105-b). */
export function TimeReadout({
  audio,
  fallbackDurationMs,
  className,
}: {
  audio: HTMLAudioElement | null;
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
 * Next (44 px) on an album, Play alone on a single; the time beside them (desktop; on a phone it's in the waveform's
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
}: {
  audio: HTMLAudioElement | null;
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

  // Previous / Next pressed while playing: this track's player starts as it opens (where the browser allows it).
  const autoplayed = useRef(false);
  useEffect(() => {
    if (!audio || autoplayed.current) return;
    autoplayed.current = true;
    try {
      if (sessionStorage.getItem(AUTOPLAY_KEY)) {
        sessionStorage.removeItem(AUTOPLAY_KEY);
        audio.play().catch(() => {});
      }
    } catch {}
  }, [audio]);

  return (
    // Wraps only where the screen is too narrow for Match beside the buttons (under ~390 px): Match's readout has one
    // width for every version (#311), so whether it wraps depends on the screen, never on the version.
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2" data-testid="transport">
      <div className="flex items-center gap-1.5 max-sm:gap-0.5">
        {tracks && <SkipTrack dir="prev" track={tracks.prev} playing={playing} />}
        <span inert={failed} className={cx("inline-flex", off)} data-testid="player-controls">
          <button
            type="button"
            onClick={() => togglePlay(audio)}
            disabled={!audio}
            aria-label={`${playing ? "Pause" : "Play"} ${label}`}
            data-testid="play-pause"
            className={cx(roundButton, playSize, "cursor-pointer bg-foreground text-background hover:opacity-90 disabled:cursor-default")}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        </span>
        {tracks && <SkipTrack dir="next" track={tracks.next} playing={playing} />}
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
}: {
  audio: HTMLAudioElement | null;
  playing: boolean;
  durationMs: number | null;
  title: string;
  artist: string;
  album: string;
  tracks?: { prev: TrackLink | null; next: TrackLink | null };
}) {
  const router = useRouter();
  const prev = tracks?.prev?.href ?? null;
  const next = tracks?.next?.href ?? null;
  const audioRef = useRef(audio);
  const playingRef = useRef(playing);
  useEffect(() => {
    audioRef.current = audio;
    playingRef.current = playing;
  });

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title, artist, album, artwork: [{ src: "/apple-icon.png", sizes: "180x180", type: "image/png" }] });
    const go = (href: string | null) => () => {
      if (!href) return;
      carryPlayback(playingRef.current);
      router.push(href);
    };
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => audioRef.current?.play().catch(() => {})],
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
      ["nexttrack", next ? go(next) : null],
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
