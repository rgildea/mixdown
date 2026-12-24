// The decoded play-through (#658): what it makes of a track's end, on an audio clock the test sets.
import { expect, test } from "@playwright/test";
import { DecodedMedia, JOINED, type DecodedTrack } from "../src/components/decoded-media";

const RATE = 44_100;
/** The Web Audio clock moves in blocks of 128 frames. */
const BLOCK_S = 128 / RATE;

type Source = { onended: (() => void) | null; startedAt: number; stopped: boolean };

/** Just enough of an AudioContext to schedule sources on a clock the test moves. */
function fakeContext() {
  const sources: Source[] = [];
  const node = { connect: (to: unknown) => to, disconnect() {}, gain: {} };
  const context = {
    currentTime: 0,
    state: "running",
    createGain: () => node,
    createBufferSource() {
      const s: Source = { onended: null, startedAt: 0, stopped: false };
      sources.push(s);
      return Object.assign(s, { connect: node.connect, start: (when: number) => void (s.startedAt = when), stop: () => void (s.stopped = true) });
    },
  };
  return { context, sources };
}

const track = (id: string, seconds: number): DecodedTrack => ({
  trackId: id,
  versionId: `${id}-v1`,
  buffer: { sampleRate: RATE } as AudioBuffer,
  frames: RATE * seconds,
});

/** Plays track A (2 s) and logs what the page is told. */
function playA() {
  const { context, sources } = fakeContext();
  const media = new DecodedMedia(context as unknown as AudioContext, track("a", 2));
  const told: string[] = [];
  for (const type of [JOINED, "pause", "ended"]) media.addEventListener(type, () => told.push(type));
  void media.play();
  return { context, sources, media, told, end: sources[0].startedAt + 2 };
}

test("a track that ends while the clock still reads the block before the join has joined, not ended (#798)", () => {
  const { context, sources, media, told, end } = playA();
  media.setNext(track("b", 3));
  expect(sources[1].startedAt).toBeCloseTo(end, 6);

  context.currentTime = end - BLOCK_S / 2;
  sources[0].onended!();

  expect(told).toEqual([JOINED]);
  expect(media.versionId).toBe("b-v1");
  expect(media.currentTime).toBe(0);
  expect(media.paused).toBe(false);
  expect(sources[1].stopped).toBe(false); // the scheduled start stands: no second one, no gap
  expect(sources).toHaveLength(2);
  media.destroy();
});

test("a track that ends with nothing scheduled after it has ended", () => {
  const { context, sources, media, told, end } = playA();
  media.canJoin = () => false; // a comment is being written
  media.setNext(track("b", 3));

  context.currentTime = end - BLOCK_S / 2;
  sources[0].onended!();

  expect(told).toEqual(["pause", "ended"]);
  expect(media.paused).toBe(true);
  expect(media.currentTime).toBe(2);
});

/** Logs the event and the time the media reports in it, as a listener on the page reads it. */
function logTimes(media: DecodedMedia) {
  const log: [string, number][] = [];
  for (const type of ["seeking", "timeupdate", "seeked"]) media.addEventListener(type, () => log.push([type, media.currentTime]));
  return log;
}

test("a seek while paused reports where it lands from its first event, as an <audio> does (#951)", () => {
  const { context } = fakeContext();
  const media = new DecodedMedia(context as unknown as AudioContext, track("a", 20));
  const log = logTimes(media);
  media.currentTime = 15;
  expect(log).toEqual([["seeking", 15], ["seeked", 15], ["timeupdate", 15]]);
});

test("a seek while playing reports where it lands, not the moment before it that the start is scheduled ahead by (#951)", () => {
  const { context, sources } = fakeContext();
  const media = new DecodedMedia(context as unknown as AudioContext, track("a", 20));
  void media.play();
  context.currentTime = 5;
  const log = logTimes(media);
  media.currentTime = 15;
  expect(log[0]).toEqual(["seeking", 15]);
  expect(log.map(([, time]) => time)).toEqual(log.map(() => 15));
  // Then it runs on from there, in step with the sound.
  context.currentTime = sources[1].startedAt + 2;
  expect(media.currentTime).toBeCloseTo(17, 6);
  media.destroy();
});

test("the hand-over's time runs up to the matched frame, never ahead of the sound", () => {
  const { context } = fakeContext();
  const media = new DecodedMedia(context as unknown as AudioContext, track("a", 20));
  const { gain } = context.createGain() as unknown as { gain: Record<string, unknown> };
  Object.assign(gain, { setValueAtTime() {}, linearRampToValueAtTime() {} });
  media.startAt(0.1, 5 * RATE, 0.01);
  expect(media.currentTime).toBeCloseTo(4.9, 6);
  media.destroy();
});
