import "client-only";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type WaveSurfer from "wavesurfer.js";
import { cx } from "@/components/ui";
import { formatCommentTime, formatTimecode, rangeFromDrag } from "@/lib/comment-rules";
import type { LoopRange } from "@/lib/loop-rules";
import { barHeights } from "@/lib/loudness-rules";
import { seekTo, skip, togglePlay, TimeReadout, useMediaTime } from "@/components/transport";
import { onThemeChange } from "@/components/theme-events";
import { avatarBg, avatarFill } from "@/components/comment-avatar";
import type { Avatar } from "@/lib/avatar-rules";
import type { DeckMedia } from "@/components/decoded-media";

/** What the player says when the version on screen can't play (#38), and Try again where a retry can help. */
export type PlayerProblem = { headline: string; detail: string; action?: ReactNode };

/** A saved comment's pin. Resolved ones (#115) are grey (`marker-resolved`). */
export type Marker = {
  id: string;
  atMs: number;
  /** A range comment's end (#139): a thin bar on the rail from the pin to here. */
  endMs?: number | null;
  label: string;
  resolved?: boolean;
  /** Its author's letters and colour (#741); none on a deleted comment kept for its replies. */
  avatar?: Avatar;
};

type Props = {
  /** The player's own transport (#105), under the waveform. */
  transport: ReactNode;
  /** Stored at upload (ADR 0010). Without both, this is the plain audio player (no pins either). */
  peaks: number[] | null;
  /** Per-slice loudness (#65): bars follow how loud each moment is. Null (older uploads): bars are the peaks. */
  loudness?: number[] | null;
  durationMs: number | null;
  /** The audible element (the deck's, #159): the waveform and playhead follow it, and clicks seek it. Null until hydrated. */
  audio: DeckMedia | null;
  /** Saved comments with a timestamp: solid pins on the rail. */
  markers?: Marker[];
  /** The draft comment's timestamp: a hollow pin on the rail and a dashed line through the bars. */
  draftMs?: number | null;
  /** The draft's end, for a range (#139). */
  draftEndMs?: number | null;
  /** The marked range, shaded between two dashed lines: the draft's (#139), or one marked to loop (#548). */
  range?: LoopRange | null;
  draftHighlighted?: boolean;
  /**
   * A drag on the waveform (#139 design): either way, from where it was pressed to where it was let go, raw (the
   * caller applies the range rules). Without it (no stored duration) a drag does nothing but seek where it ends.
   */
  onDragRange?: (aMs: number, bMs: number, pointerType: string) => void;
  activeMarkerId?: string | null;
  onMarkerClick?: (id: string) => void;
  /** The version can't play (#38): its message sits in the well over faded bars, and play and seek are off. */
  problem?: PlayerProblem | null;
  /** The live meter (#191): under the well, on desktop and a phone alike (#526). */
  meter?: ReactNode;
};

/** CSS custom properties from globals.css, resolved for the canvas (which can't read var()). */
function token(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

const pct = (ms: number, durationMs: number) => `${Math.min(100, Math.max(0, (ms / durationMs) * 100))}%`;

/** The unsaved draft's pin: 10×14, flat top, pointed bottom, hollow. */
function DraftPin({ active }: { active: boolean }) {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true" className="block">
      <path
        d="M2 .75h6c.7 0 1.25.55 1.25 1.25v7.6L5 13.05.75 9.6V2c0-.7.55-1.25 1.25-1.25Z"
        className={cx("fill-surface-sunken stroke-[1.5]", active ? "stroke-foreground" : "stroke-marker")}
      />
    </svg>
  );
}

/**
 * A saved comment's pin: the draft's shape and height, 16 wide so its author's letters can be read (#741), in their
 * colour. Selected it's `foreground`, resolved grey, both with the letters.
 */
function Pin({ avatar, active, resolved }: { avatar?: Avatar; active: boolean; resolved?: boolean }) {
  return (
    <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true" className="block">
      <path
        d="M2 0h12a2 2 0 0 1 2 2v8l-8 4-8-4V2a2 2 0 0 1 2-2Z"
        className={active ? "fill-foreground" : resolved ? "fill-marker-resolved" : avatar ? avatarFill(avatar) : "fill-marker"}
      />
      {avatar && (
        <text
          x="8"
          y="8.75"
          textAnchor="middle"
          className={cx("font-sans font-semibold", active ? "fill-background" : "fill-on-avatar", [...avatar.letters].length > 1 ? "text-[8px]" : "text-[10px]")}
        >
          {avatar.letters}
        </text>
      )}
    </svg>
  );
}

/** The warning triangle beside the problem's headline (mockup 38-a). */
function WarnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0 text-danger">
      <path d="M8 1.8l6.6 12H1.4z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 6.2v3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="11.8" r=".85" fill="currentColor" />
    </svg>
  );
}

/**
 * The can't-play message (#38, mockup 38-a), filling the well so the player never changes height (#311): words and
 * Try again side by side, or stacked on a phone (smaller, the second line in the well too). The veil fades the bars.
 */
function ProblemMessage({ problem }: { problem: PlayerProblem }) {
  return (
    <div
      role="alert"
      data-testid="playback-problem"
      className="absolute inset-0 z-30 flex items-center justify-center gap-4 rounded-control bg-surface-sunken/70 px-4 py-2 max-sm:flex-col max-sm:gap-1.5 max-sm:px-3 max-sm:text-center"
    >
      <div className="max-w-[440px]">
        <p className="flex items-center gap-2 font-medium text-foreground max-sm:justify-center max-sm:text-sm">
          <WarnIcon />
          {problem.headline}
        </p>
        <p className="text-sm text-subtle max-sm:text-xs">{problem.detail}</p>
      </div>
      {problem.action}
    </div>
  );
}

/**
 * The mix player: a waveform drawn from stored loudness (or, for older uploads, peaks) over an audio element with no
 * controls of its own. wavesurfer.js plays through that element, so audio still streams from the signed URL with range
 * requests and the file is never downloaded or decoded up front. Our transport (#105) plays and pauses it; the well is
 * also the keyboard's and screen reader's seek slider (← → 5 s, Page Up/Down 30 s, Home/End, Space plays).
 *
 * Clicking the waveform only seeks; playback starts only from the play button. A drag marks a range for a comment
 * (#139) and never scrubs (RG 2026-12-10), so wavesurfer's own clicks are off and the well handles both. Three marks
 * never collide: comment pins sit on a rail above the well; the draft's dashed line sits under the playhead,
 * which we draw ourselves (wavesurfer's own cursor is off) so the layering is ours.
 */
export function WaveformPlayer({
  transport,
  peaks,
  loudness = null,
  durationMs,
  audio,
  markers = [],
  draftMs = null,
  draftEndMs = null,
  range = null,
  draftHighlighted = false,
  onDragRange,
  activeMarkerId = null,
  onMarkerClick,
  problem = null,
  meter = null,
}: Props) {
  const waveRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const hasWaveform = peaks !== null && peaks.length > 0 && durationMs !== null;
  // Each mix scaled to itself on a dB scale (ADR 0010); a limited master's peaks would be a flat block.
  const bars = useMemo(
    () => (loudness && loudness.length > 0 && durationMs !== null ? barHeights(loudness, durationMs) : peaks),
    [loudness, peaks, durationMs],
  );

  // The element at the time wavesurfer loads (it's imported lazily); a later switch hands it the new one below.
  const audioNow = useRef(audio);
  useEffect(() => {
    audioNow.current = audio;
  });
  const wsRef = useRef<WaveSurfer | null>(null);
  const hasAudio = audio !== null;
  // Can't play (#38): every bar in the resting colour, as if nothing had played (the veil fades them further). Read
  // when wavesurfer is created too, so one created after the failure starts that way.
  const failed = problem !== null;
  const failedRef = useRef(failed);
  useEffect(() => {
    failedRef.current = failed;
  });

  useEffect(() => {
    const container = waveRef.current;
    if (!hasWaveform || !bars || !hasAudio || !container) return;
    let destroyed = false;

    import("wavesurfer.js").then(({ default: WaveSurfer }) => {
      const media = audioNow.current;
      if (destroyed || !media) return;
      const w = WaveSurfer.create({
        container,
        // wavesurfer reads any media-like object (it ships one for Web Audio): the decoded play-through is one (#658).
        media: media as HTMLMediaElement,
        peaks: [bars],
        duration: durationMs / 1000,
        height: 80,
        barWidth: 2,
        barGap: 1,
        barRadius: 1,
        // Flat bars: played in the text colour, unplayed recessed; amber is only the playhead.
        waveColor: token(container, "--waveform-rest"),
        progressColor: token(container, failedRef.current ? "--waveform-rest" : "--waveform-played"),
        cursorWidth: 0,
        // The well seeks on a click and marks a range on a drag itself (#139): no scrubbing.
        interact: false,
      });
      w.on("ready", () => !destroyed && setReady(true));
      // Every frame while playing.
      w.on("timeupdate", (seconds) => {
        if (playheadRef.current) playheadRef.current.style.left = pct(seconds * 1000, durationMs);
      });
      wsRef.current = w;
    });

    return () => {
      destroyed = true;
      wsRef.current?.destroy();
      wsRef.current = null;
    };
  }, [hasWaveform, bars, durationMs, hasAudio]);

  // Follow what's audible: a version switch (#159) hands wavesurfer the new element, and a hand-over the decoded
  // play-through (#658), already at the same time, so the playhead never jumps.
  useEffect(() => {
    if (!hasWaveform || !audio) return;
    const ws = wsRef.current;
    if (ws && ws.getMediaElement() !== audio) ws.setMediaElement(audio as HTMLMediaElement);
    const movePlayhead = () => {
      if (playheadRef.current) playheadRef.current.style.left = pct(audio.currentTime * 1000, durationMs);
    };
    movePlayhead();
    // Seeks while paused don't always produce a wavesurfer timeupdate; the media events cover them.
    audio.addEventListener("seeking", movePlayhead);
    audio.addEventListener("timeupdate", movePlayhead);
    return () => {
      audio.removeEventListener("seeking", movePlayhead);
      audio.removeEventListener("timeupdate", movePlayhead);
    };
  }, [hasWaveform, audio, durationMs]);

  // The bars' colours, read from the tokens: again when the version can't play (#38), and when the theme changes
  // (#242: the switch, or the device with System picked), since the canvas doesn't follow CSS by itself.
  useEffect(() => {
    const ws = wsRef.current;
    const container = waveRef.current;
    if (!ws || !container || !ready) return;
    const paint = () =>
      ws.setOptions({
        waveColor: token(container, "--waveform-rest"),
        progressColor: token(container, failed ? "--waveform-rest" : "--waveform-played"),
      });
    paint();
    return onThemeChange(paint);
  }, [failed, ready]);

  // The well is the seek slider for keyboards and screen readers (#105: the native controls carried this before).
  // Its value, to the second: this re-renders once a second while playing, the card around it doesn't.
  const media = useMediaTime(audio, durationMs);
  const durS = media.durationMs !== null ? media.durationMs / 1000 : 0;
  // Not while it can't play (#38): its message and Try again sit in the well, and a slider's content is hidden from
  // screen readers (and an aria-disabled slider would disable Try again too).
  const slider =
    failed || !audio
      ? {}
      : ({
          role: "slider",
          tabIndex: 0,
          "aria-label": "Seek",
          "aria-valuemin": 0,
          "aria-valuemax": Math.floor(durS),
          "aria-valuenow": Math.floor(media.timeMs / 1000),
          "aria-valuetext": `${formatTimecode(media.timeMs)}${media.durationMs !== null ? ` of ${formatTimecode(media.durationMs)}` : ""}`,
          onKeyDown: (e: React.KeyboardEvent) => {
            const step: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30 };
            if (e.key in step) skip(audio, step[e.key]);
            else if (e.key === "Home") seekTo(audio, 0);
            else if (e.key === "End" && durS > 0) seekTo(audio, durS);
            else if (e.key === " " || e.key === "Enter") togglePlay(audio);
            else return;
            e.preventDefault();
          },
        } as const);
  // A press on the well (#139): a click seeks where it lands; a drag past a few pixels marks a range for a comment
  // instead, shaded as it moves. `touch-pan-y` leaves vertical swipes to the page, which cancels the press.
  const press = useRef<{ id: number; x: number; aMs: number; dragging: boolean } | null>(null);
  const [drag, setDrag] = useState<{ aMs: number; bMs: number } | null>(null);
  const msAt = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (durationMs ?? 0);
  };
  const pointer =
    failed || !audio || !hasWaveform
      ? {}
      : {
          onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
            if (e.button !== 0) return;
            press.current = { id: e.pointerId, x: e.clientX, aMs: msAt(e), dragging: false };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          },
          onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
            const p = press.current;
            if (!p || p.id !== e.pointerId || !onDragRange) return;
            if (!p.dragging && Math.abs(e.clientX - p.x) < (e.pointerType === "touch" ? 10 : 4)) return;
            p.dragging = true;
            setDrag({ aMs: p.aMs, bMs: msAt(e) });
          },
          onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
            const p = press.current;
            if (!p || p.id !== e.pointerId) return;
            press.current = null;
            setDrag(null);
            if (p.dragging && onDragRange) onDragRange(p.aMs, msAt(e), e.pointerType);
            else seekTo(audio, msAt(e) / 1000);
          },
          onPointerCancel: () => {
            press.current = null;
            setDrag(null);
          },
        };
  // What the draft marks show: the drag in progress (as it will post), else the composer's draft.
  const live = drag && durationMs !== null ? rangeFromDrag(drag.aMs, drag.bMs, durationMs) : null;
  const shownAt = live ? live.atMs : draftMs;
  const shownEnd = live ? live.endMs : draftMs !== null ? draftEndMs : null;
  const shaded = !live ? range : live.endMs !== null ? { atMs: live.atMs, endMs: live.endMs } : null;

  // On a phone the time sits in the well's corner (mockup 105-b); on desktop it's beside Play.
  const cornerTime = (
    <TimeReadout
      audio={audio}
      fallbackDurationMs={durationMs}
      className={cx(
        "pointer-events-none absolute right-2 bottom-1.5 z-20 rounded-marker bg-surface-sunken px-1.5 py-0.5 text-xs ring-1 ring-line ring-inset sm:hidden",
        failed && "hidden",
      )}
    />
  );

  // The draft's timecode sits beside its pin, flipped to the left near the end so it stays in view.
  const draftFlip = hasWaveform && shownAt !== null && (shownEnd ?? shownAt) / durationMs > 0.85;

  return (
    // data-player: where a press counts as the gesture that starts loudness matching's audio (#91).
    <div className="flex flex-col gap-3" data-player>
      <div className="flex flex-col">
      {hasWaveform && (
        <div className="flex flex-col gap-1.5">
          {/* The comment rail. Pins are mouse shortcuts; the comment list below has the same actions for keyboards. */}
          <div className="relative h-3.5" data-testid="comment-rail">
            {/* A range's thin bar from its pin to its end (#139 R3), under the pins; the bars never shade the music. */}
            {markers.map(
              (m) =>
                m.endMs != null && (
                  <div
                    key={`${m.id}-range`}
                    aria-hidden="true"
                    data-testid="comment-range"
                    data-at-ms={m.atMs}
                    data-end-ms={m.endMs}
                    className={cx(
                      "pointer-events-none absolute top-1.5 h-0.5 rounded-full",
                      m.id === activeMarkerId ? "bg-foreground" : m.resolved ? "bg-marker-resolved" : cx("opacity-60", m.avatar ? avatarBg(m.avatar) : "bg-marker"),
                    )}
                    style={{ left: pct(m.atMs, durationMs), width: `calc(${pct(m.endMs, durationMs)} - ${pct(m.atMs, durationMs)})` }}
                  />
                ),
            )}
            {markers.map((m) => (
              <button
                key={m.id}
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                title={`${formatCommentTime(m.atMs, m.endMs ?? null)} · ${m.label}`}
                data-testid="comment-pin"
                data-at-ms={m.atMs}
                data-resolved={m.resolved ? "" : undefined}
                onClick={() => onMarkerClick?.(m.id)}
                className={cx(
                  "absolute top-0 -ml-2 cursor-pointer transition-transform duration-[120ms] hover:-translate-y-0.5",
                  m.id === activeMarkerId && "-translate-y-0.5",
                )}
                style={{ left: pct(m.atMs, durationMs) }}
              >
                <Pin avatar={m.avatar} active={m.id === activeMarkerId} resolved={m.resolved} />
              </button>
            ))}
            {shownAt !== null && (
              <div
                data-testid="draft-pin"
                data-at-ms={shownAt}
                data-end-ms={shownEnd ?? undefined}
                aria-hidden="true"
                className={cx(
                  "pointer-events-none absolute top-0 -ml-[5px] flex items-start gap-1.5 transition-transform duration-[120ms]",
                  draftFlip && "flex-row-reverse",
                  draftHighlighted && "-translate-y-0.5",
                )}
                // Flipped: the pin stays on the time, the label grows to its left.
                style={draftFlip ? { right: `calc(100% - ${pct(shownAt, durationMs)} - 5px)` } : { left: pct(shownAt, durationMs) }}
              >
                <DraftPin active={draftHighlighted} />
                <span className="-mt-px font-mono text-xs font-medium leading-4 whitespace-nowrap text-accent-text">
                  {formatCommentTime(shownAt, shownEnd)}
                </span>
              </div>
            )}
          </div>

          {/* `isolate`: the draft line and playhead layer inside the well only, so a menu above the player (the version
              picker, z-20) always covers them (#168). */}
          <div
            className="relative isolate touch-pan-y rounded-control select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            data-testid="seek"
            {...slider}
            {...pointer}
          >
            {/* Decorative for assistive tech: the well around it is the seek slider. */}
            <div
              ref={waveRef}
              data-testid="waveform"
              data-ready={ready || undefined}
              aria-hidden="true"
              className="box-content h-20 w-full cursor-pointer rounded-control bg-surface-sunken py-2"
            />
            {shownAt !== null && shownEnd === null && !failed && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 z-10 border-l border-dashed border-foreground"
                style={{ left: pct(shownAt, durationMs) }}
              />
            )}
            {/* A range (#139 R1): the stretch shaded in the accent, with a dashed line at each end. */}
            {shaded && !failed && (
              <div
                aria-hidden="true"
                data-testid="draft-range"
                className="pointer-events-none absolute inset-y-0 z-10 border-x border-dashed border-foreground bg-marker/15"
                style={{ left: pct(shaded.atMs, durationMs), width: `calc(${pct(shaded.endMs, durationMs)} - ${pct(shaded.atMs, durationMs)})` }}
              />
            )}
            {/* Over the draft line but only across the bars (inset-y-2): on the same time, the dashes still show
                in the well's top and bottom padding. */}
            <div
              ref={playheadRef}
              data-testid="playhead"
              aria-hidden="true"
              className={cx("pointer-events-none absolute inset-y-2 z-20 -ml-px w-0.5 bg-playhead", failed && "hidden")}
              style={{ left: "0%" }}
            />
            {cornerTime}
            {problem && <ProblemMessage problem={problem} />}
          </div>
        </div>
      )}
      {/* No waveform (the browser couldn't scan the file at upload): an empty well the same height as the rail and
          waveform, so switching to or from this version doesn't move the player (#311). `isolate`, like the waveform's
          well: its message and slider layer inside it, so the version picker's menu (z-20) covers them. */}
      {!hasWaveform && (
        <div
          data-testid="waveform-missing"
          className="relative isolate mt-5 box-content flex h-20 items-center justify-center rounded-control bg-surface-sunken py-2 text-sm text-subtle"
        >
          {problem ? <ProblemMessage problem={problem} /> : "No waveform for this version"}
          {/* The seek slider over the well, beside its text rather than around it (a slider's content is hidden from
              screen readers). No bars to drag: a press seeks to where it lands (the native bar did this before, #105). */}
          {!failed && audio && (
            <div
              className="absolute inset-0 z-10 cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              data-testid="seek"
              {...slider}
              onPointerDown={(e) => {
                if (durS <= 0) return;
                const r = e.currentTarget.getBoundingClientRect();
                seekTo(audio, Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * durS);
              }}
            />
          )}
          {cornerTime}
        </div>
      )}
      </div>
      {meter}
      {transport}
    </div>
  );
}
