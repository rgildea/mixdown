import "client-only";

/**
 * What the player reads its time and state from (ADR 0029): the deck's audible `<audio>`, or its decoded play-through
 * once a track has handed over to Web Audio (#658). An element satisfies it as it is. The transport, waveform (wavesurfer
 * takes any media-like object), meter, comment timestamps and lock screen all read this, never an element directly.
 */
export interface DeckMedia extends EventTarget {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly readyState: number;
  volume: number;
  play(): Promise<void>;
  pause(): void;
  setAttribute(name: string, value: string): void;
}

/**
 * A track decoded whole for gapless joins. `frames`: how much of `buffer` plays, the stored length when the browser left
 * encoder padding in (ADR 0029 point 3); the padding is never played, and never copied away (memory on a phone).
 */
export type DecodedTrack = { trackId: string; versionId: string; buffer: AudioBuffer; frames: number };

/** A decoded track's length in seconds: what plays of it. */
const lengthOf = (t: DecodedTrack) => t.frames / t.buffer.sampleRate;

/** Fired on the decoded media when the next track takes over on the sample: `detail` is the track now playing. */
export const JOINED = "mixdown:joined";
export type JoinedDetail = { trackId: string; versionId: string };

/** How often the time is reported while playing, as an element's "timeupdate" is (about 4 a second). */
const TICK_MS = 250;
/** How far ahead a start from a press is scheduled: soon enough to feel instant, late enough to start on time. */
const LEAD_S = 0.03;
/** The next track isn't scheduled with less than this left: too late to start it on the sample. */
const MIN_LEAD_S = 0.05;

type Playing = { source: AudioBufferSourceNode; gain: GainNode };

/**
 * The decoded play-through (#658, ADR 0029 point 2): the playing track and the next one, as AudioBuffers, the next
 * started on the sample the playing one ends (`AudioBufferSourceNode.start(when)`), which joins them with no gap in every
 * browser the spike tried. It looks enough like an `<audio>` (`DeckMedia`, plus the parts wavesurfer reads) that the
 * player follows it the same way: "play", "pause", "timeupdate", "seeking", "seeked", "durationchange" and, at the end of
 * the last track, "ended". At a join it fires JOINED instead, with the track now playing, and its time starts again
 * from 0:00.
 *
 * A join is made only while `canJoin()` says so (a comment being written stops play at the end of its track, spike
 * mockup B): checked on each tick and as the comment box changes, so the next track is unscheduled or scheduled again as that changes. A track with no
 * next decoded ends, and the page plays on from an element (part 1's join, with a short gap).
 *
 * Everything plays through `output`, which loudness matching routes as it does an element's source (its fade, its
 * matched gain, the meter's send). The deck holds at most this one, and releases it (`destroy`) when it's dropped.
 */
export class DecodedMedia extends EventTarget implements DeckMedia {
  readonly context: AudioContext;
  readonly output: GainNode;
  /** The track playing, or paused on. */
  current: DecodedTrack;
  /** The track that joins on at the end of `current`, once decoded. */
  next: DecodedTrack | null = null;
  /** Checked before each join: false holds play at the end of the track. */
  canJoin: () => boolean = () => true;

  private playing: Playing | null = null;
  private queued: Playing | null = null;
  /** While playing: the context time at which `current` started (its frame 0), so its time is `context.currentTime - t0`. */
  private t0 = 0;
  /**
   * While playing: the least its time reads. A start is scheduled LEAD_S ahead, and until the clock gets there the time
   * would read that much before where it starts: a comment moved to 0:15 would say 0:14 (#951).
   */
  private from = 0;
  /** While paused: the time paused at. */
  private pos = 0;
  private isEnded = false;
  private tick: ReturnType<typeof setInterval> | undefined;
  private destroyed = false;

  // What wavesurfer and the loudness hook read or set on any media; nothing here uses them.
  volume = 1;
  muted = false;
  playbackRate = 1;
  preservesPitch = true;
  autoplay = false;
  controls = false;
  readonly seeking = false;
  readonly readyState = 4;
  readonly error = null;
  readonly src = "";
  readonly currentSrc = "";

  constructor(context: AudioContext, current: DecodedTrack) {
    super();
    this.context = context;
    this.output = context.createGain();
    this.current = current;
  }

  get paused() {
    return this.playing === null;
  }

  get ended() {
    return this.isEnded;
  }

  /** The playing track's length, the next's once it has taken over. */
  get duration() {
    return lengthOf(this.now().track);
  }

  get currentTime() {
    return this.now().time;
  }

  set currentTime(t: number) {
    this.seek(t);
  }

  /** The version playing (the next track's from the moment it joins). */
  get versionId() {
    return this.now().track.versionId;
  }

  play(): Promise<void> {
    if (this.destroyed || this.playing) return Promise.resolve();
    const from = this.isEnded ? 0 : this.pos;
    this.isEnded = false;
    if (this.context.state !== "running") this.context.resume().catch(() => {});
    this.startAt(this.context.currentTime + LEAD_S, Math.round(from * this.current.buffer.sampleRate), 0);
    return Promise.resolve();
  }

  pause() {
    if (!this.playing) return;
    this.advance();
    this.pos = this.currentTime;
    this.stopSources();
    this.dispatch("pause");
  }

  /**
   * Starts `current` at context time `when` from frame `offset` (the hand-over's matched frame), fading in over `fade`
   * seconds (the hand-over's cross-fade; 0 for a plain start), and schedules the next track's join.
   */
  startAt(when: number, offset: number, fade: number) {
    if (this.destroyed) return;
    const wasPaused = this.playing === null;
    this.start(when, offset, fade);
    if (wasPaused) this.dispatch("play");
    this.dispatch("timeupdate");
  }

  /** `startAt` without telling the page. */
  private start(when: number, offset: number, fade: number) {
    this.stopSources();
    const rate = this.current.buffer.sampleRate;
    this.playing = this.source(this.current, when, offset);
    if (fade > 0) {
      const g = this.playing.gain.gain;
      g.setValueAtTime(0, when);
      g.linearRampToValueAtTime(1, when + fade);
    }
    this.t0 = when - offset / rate;
    // A hand-over (it has a fade) carries on from the element, still heard until `when`: its time runs up to the start.
    this.from = fade > 0 ? 0 : offset / rate;
    this.isEnded = false;
    this.schedule();
    clearInterval(this.tick);
    this.tick = setInterval(() => this.onTick(), TICK_MS);
  }

  /** Paused at `time` of `current` (a hand-over while paused). */
  positionAt(time: number) {
    this.pos = Math.min(Math.max(0, time), lengthOf(this.current));
  }

  /** The next track to join on, or none; scheduled at once when playing (and allowed). */
  setNext(next: DecodedTrack | null) {
    if (this.destroyed || next === this.next) return;
    this.advance();
    this.unschedule();
    this.next = next;
    this.schedule();
  }

  /** Next pressed while the next track is decoded: it starts now, from its start, playing if `play`. */
  skipToNext(play: boolean) {
    if (!this.next) return false;
    this.stopSources();
    this.current = this.next;
    this.next = null;
    this.pos = 0;
    this.isEnded = false;
    this.dispatch("durationchange");
    this.dispatch("loadedmetadata");
    if (play) this.startAt(this.context.currentTime + LEAD_S, 0, 0);
    else {
      this.dispatch("pause");
      this.dispatch("timeupdate");
    }
    return true;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    const wasPlaying = this.playing !== null;
    this.stopSources();
    this.output.disconnect();
    this.next = null;
    if (wasPlaying) this.dispatch("pause");
  }

  // HTMLMediaElement parts wavesurfer may call on any media.
  load() {}
  remove() {}
  removeAttribute() {}
  setAttribute() {}
  canPlayType() {
    return "";
  }

  // --- Internals ---

  /** Plays `track` from frame `offset` at context time `when`, up to its kept length. */
  private source(track: DecodedTrack, when: number, offset: number): Playing {
    const source = this.context.createBufferSource();
    source.buffer = track.buffer;
    const rate = track.buffer.sampleRate;
    const gain = this.context.createGain();
    source.connect(gain).connect(this.output);
    const p: Playing = { source, gain };
    source.onended = () => this.onSourceEnded(p);
    source.start(when, offset / rate, Math.max(0, track.frames - offset) / rate);
    return p;
  }

  /** Where play is: the next track once the context has passed the join, even before a tick has caught up with it. */
  private now(): { track: DecodedTrack; time: number } {
    if (!this.playing) return { track: this.current, time: this.pos };
    const t = this.context.currentTime - this.t0;
    const length = lengthOf(this.current);
    if (this.queued && this.next && t >= length) return { track: this.next, time: Math.min(t - length, lengthOf(this.next)) };
    return { track: this.current, time: Math.min(Math.max(this.from, t), length) };
  }

  /** Joins once the clock has passed the end of the playing track. */
  private advance() {
    if (this.context.currentTime - this.t0 >= lengthOf(this.current)) this.join();
  }

  /** The join has happened: the next track becomes the playing one, and the page is told. */
  private join() {
    if (!this.playing || !this.queued || !this.next) return;
    const length = lengthOf(this.current);
    const old = this.playing;
    this.playing = this.queued;
    this.queued = null;
    this.t0 += length;
    this.from = 0;
    this.current = this.next;
    this.next = null;
    old.source.onended = null;
    old.gain.disconnect();
    this.dispatch("durationchange");
    this.dispatch("loadedmetadata");
    this.dispatchEvent(new CustomEvent<JoinedDetail>(JOINED, { detail: { trackId: this.current.trackId, versionId: this.current.versionId } }));
    this.dispatch("timeupdate");
  }

  /** Schedules the next track on the sample the playing one ends, if allowed and there's time. */
  private schedule() {
    if (!this.playing || this.queued || !this.next || !this.canJoin()) return;
    const at = this.t0 + lengthOf(this.current);
    if (at - this.context.currentTime < MIN_LEAD_S) return;
    this.queued = this.source(this.next, at, 0);
  }

  private unschedule() {
    const q = this.queued;
    if (!q) return;
    this.queued = null;
    q.source.onended = null;
    try {
      q.source.stop();
    } catch {}
    q.gain.disconnect();
  }

  private stopSources() {
    this.unschedule();
    const p = this.playing;
    this.playing = null;
    clearInterval(this.tick);
    if (!p) return;
    p.source.onended = null;
    try {
      p.source.stop();
    } catch {}
    p.gain.disconnect();
  }

  private onTick() {
    if (this.destroyed || !this.playing) return;
    this.holdChanged();
    this.dispatch("timeupdate");
  }

  /**
   * A comment was started or posted: hold at the end, or join after all. Called on each tick and the moment the comment
   * box changes, so a comment started in the last tick before a join still holds (#658 review).
   */
  holdChanged() {
    if (this.destroyed || !this.playing) return;
    this.advance(); // a join already made on the audio clock isn't undone
    const allowed = this.canJoin();
    if (!allowed && this.queued) this.unschedule();
    else if (allowed && !this.queued) this.schedule();
  }

  /** The playing track ran out with nothing joined on: paused at its end, as an element is. */
  private onSourceEnded(p: Playing) {
    if (this.destroyed) return;
    // The track ran out with the next one scheduled on its last sample: that's the join, whatever the clock says. A
    // browser can report the end while the clock still reads the audio block before it (#798); going by the clock took
    // that for the end of play, and the page started the next track over, 30 ms late.
    if (p === this.playing) this.join();
    // Stopped by a seek or a pause (onended was cleared), or the track that just joined out: not the end.
    if (p !== this.playing || this.context.currentTime - this.t0 < lengthOf(this.current) - 0.05) return;
    this.playing = null;
    clearInterval(this.tick);
    p.gain.disconnect();
    this.pos = lengthOf(this.current);
    this.isEnded = true;
    this.dispatch("timeupdate");
    this.dispatch("pause");
    this.dispatch("ended");
  }

  private seek(t: number) {
    if (this.destroyed) return;
    this.advance();
    const to = Math.min(Math.max(0, Number.isFinite(t) ? t : 0), lengthOf(this.current));
    if (this.playing) {
      // From memory: no buffering, so it restarts at once, and the next track is scheduled again from there.
      this.start(this.context.currentTime + LEAD_S, Math.round(to * this.current.buffer.sampleRate), 0);
    } else {
      this.pos = to;
      this.isEnded = false;
    }
    // Told once it has moved: an <audio> already reports the new time on "seeking", and an open comment reads it then (#951).
    this.dispatch("seeking");
    this.dispatch("seeked");
    this.dispatch("timeupdate");
  }

  private dispatch(type: string) {
    this.dispatchEvent(new Event(type));
  }
}
