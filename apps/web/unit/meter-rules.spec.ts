// The live meter (#191): the scale, the bars' movement (rise, fall, hold, over), and the signal side's true peak and
// momentary / short-term loudness.
import { expect, test } from "@playwright/test";
import {
  FALL_DB_PER_S,
  formatReadout,
  HOLD_MS,
  LiveMeter,
  PeakWindow,
  METER_TICKS,
  REST,
  scalePosition,
  settle,
  toDb,
  type Bar,
} from "../src/lib/meter-rules";

function tone(rate: number, seconds: number, amp: number, hz = 1000, phase = 0): Float32Array {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate + phase);
  return out;
}
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Feeds the same signal to `channels` channels in 128-frame render quanta, like the audio thread. */
function feed(m: LiveMeter, signal: Float32Array, channels = 2, quantum = 128) {
  for (let f = 0; f < signal.length; f += quantum) {
    const part = signal.subarray(f, Math.min(signal.length, f + quantum));
    m.push(Array.from({ length: channels }, () => part));
  }
}

/** A five-mark scale (the old desktop bridge's, #226 B): scalePosition takes any evenly drawn scale. */
const FIVE = [0, -6, -12, -24, -48] as const;

test.describe("scale", () => {
  test("ticks are evenly spaced, linear in dB between them", () => {
    expect(scalePosition(0, FIVE)).toBe(1);
    expect(scalePosition(-6, FIVE)).toBeCloseTo(0.75);
    expect(scalePosition(-12, FIVE)).toBeCloseTo(0.5);
    expect(scalePosition(-24, FIVE)).toBeCloseTo(0.25);
    expect(scalePosition(-9, FIVE)).toBeCloseTo(0.625);
    expect(scalePosition(-36, FIVE)).toBeCloseTo(0.125);
    expect(scalePosition(-3, METER_TICKS)).toBeCloseTo(0.8);
    expect(scalePosition(-1.5, METER_TICKS)).toBeCloseTo(0.9);
  });

  test("empty at or below the floor, NaN and silence; full at 0 and over", () => {
    for (const db of [-48, -60, -Infinity, NaN]) expect(scalePosition(db, FIVE)).toBe(0);
    for (const db of [0, 0.4, 6, Infinity]) expect(scalePosition(db, METER_TICKS)).toBe(1);
  });
});

test.describe("bar movement", () => {
  test("rises at once, falls 20 dB in 1.5 s", () => {
    let b = settle(REST, -6, 16);
    expect(b.level).toBe(-6);
    b = settle(b, -Infinity, 750);
    expect(b.level).toBeCloseTo(-16);
    expect(FALL_DB_PER_S * 1.5).toBeCloseTo(20);
  });

  test("the tick holds for 1.5 s, then falls, never below the bar", () => {
    let b = settle(REST, -3, 16);
    b = settle(b, -Infinity, HOLD_MS - 16);
    expect(b.hold).toBe(-3);
    b = settle(b, -Infinity, 300); // 1.8 s held: falls only for this frame's time, from where it was
    expect(b.hold).toBeCloseTo(-3 - FALL_DB_PER_S * 0.3);
    expect(b.hold).toBeGreaterThanOrEqual(b.level);
    // A new, higher peak resets the hold.
    b = settle(b, -1, 16);
    expect(b).toMatchObject({ hold: -1, heldMs: 0 });
  });

  test("rests below the scale instead of falling forever", () => {
    let b: Bar = settle(REST, -40, 16);
    for (let i = 0; i < 200; i++) b = settle(b, -Infinity, 16);
    expect(b).toMatchObject({ level: -Infinity, hold: -Infinity });
  });

  test("over only when it reads above 0.0 dBTP (as the Stats panel rounds), and it sticks", () => {
    expect(settle(REST, 0, 16).over).toBe(false);
    expect(settle(REST, 0.04, 16).over).toBe(false);
    const over = settle(REST, 0.05, 16);
    expect(over.over).toBe(true);
    expect(settle(over, -20, 5000).over).toBe(true);
  });

  test("a NaN peak or a negative frame time counts as nothing", () => {
    const b = settle(REST, -6, 16);
    expect(settle(b, NaN, -5)).toEqual({ ...b, heldMs: b.heldMs });
  });
});

test.describe("signal", () => {
  test("a 0 dBFS sine at a quarter of the rate reads its true peak (+3 dB between samples)", () => {
    // fs/4 at a 45° phase: every sample is ±0.707, the waveform peaks at 1.0 between them.
    const rate = 48000;
    const m = new LiveMeter(rate, 2);
    feed(m, tone(rate, 0.1, 1, rate / 4, Math.PI / 4));
    const [l, r] = m.takePeaks();
    expect(round1(l)).toBeGreaterThanOrEqual(-0.2);
    expect(r).toBe(l);
    // Nothing new since: −Infinity, so the bar falls.
    expect(m.takePeaks()).toEqual([-Infinity, -Infinity]);
  });

  test("each channel is its own peak", () => {
    const m = new LiveMeter(48000, 2);
    m.push([tone(48000, 0.05, 0.5), tone(48000, 0.05, 0.25)]);
    const [l, r] = m.takePeaks();
    expect(round1(l)).toBe(round1(toDb(0.5)));
    expect(round1(r)).toBe(round1(toDb(0.25)));
  });

  test("momentary after 400 ms, short-term after 3 s; a 1 kHz stereo sine at −20 dBFS reads −20 LUFS", () => {
    // BS.1770: a 0 dBFS 1 kHz sine in one channel reads −3.01 LUFS, so in both it reads 0, and at −20 dBFS, −20.
    const rate = 48000;
    const amp = Math.pow(10, -20 / 20);
    const m = new LiveMeter(rate, 2);
    feed(m, tone(rate, 0.35, amp));
    expect(m.loudness()).toEqual({ momentary: null, shortTerm: null });
    feed(m, tone(rate, 0.1, amp));
    expect(round1(m.loudness().momentary!)).toBeCloseTo(-20, 0);
    expect(m.loudness().shortTerm).toBeNull();
    feed(m, tone(rate, 2.6, amp));
    expect(round1(m.loudness().shortTerm!)).toBeCloseTo(-20, 0);
  });

  test("windows move: momentary follows a drop at once, short-term only over 3 s", () => {
    const rate = 48000;
    const m = new LiveMeter(rate, 2);
    feed(m, tone(rate, 3, 0.1));
    const before = m.loudness();
    feed(m, tone(rate, 0.4, 0.01));
    const after = m.loudness();
    expect(after.momentary! - before.momentary!).toBeCloseTo(-20, 0);
    expect(after.shortTerm!).toBeGreaterThan(before.shortTerm! - 3);
  });

  test("silence reads −∞; mono is one channel", () => {
    const m = new LiveMeter(48000, 1);
    m.push([new Float32Array(48000)]);
    expect(m.loudness().momentary).toBe(-Infinity);
    expect(m.takePeaks()).toEqual([-Infinity]);
  });

  test("reset forgets the windows", () => {
    const m = new LiveMeter(48000, 2);
    feed(m, tone(48000, 1, 0.5));
    m.reset();
    expect(m.loudness()).toEqual({ momentary: null, shortTerm: null });
    expect(m.takePeaks()).toEqual([-Infinity, -Infinity]);
  });
});

test("readouts: one decimal, a real minus sign, a dash before a value, −∞ for silence", () => {
  expect(formatReadout(-7.94)).toBe("−7.9");
  expect(formatReadout(-0.04)).toBe("0.0");
  expect(formatReadout(0.3)).toBe("0.3");
  expect(formatReadout(null)).toBe("—");
  expect(formatReadout(NaN)).toBe("—");
  expect(formatReadout(-Infinity)).toBe("−∞");
});

test.describe("Peak readout window", () => {
  test("the highest of the last 1.5 s, below the scale too; frames with nothing new don't count", () => {
    const w = new PeakWindow();
    w.push(0, -50);
    w.push(16, -Infinity);
    expect(w.value(16)).toBe(-50); // a quiet fade-out reads its level, not silence
    w.push(100, -20);
    w.push(1000, -30);
    expect(w.value(1000)).toBe(-20);
    w.push(1700, -Infinity);
    expect(w.value(1700)).toBe(-30); // −20 is older than 1.5 s
  });

  test("−∞ only after 1.5 s of nothing but silence; clear forgets", () => {
    const w = new PeakWindow();
    w.push(0, -12);
    for (let t = 16; t <= 1600; t += 16) w.push(t, -Infinity);
    expect(w.value(1600)).toBe(-Infinity);
    w.push(1616, -6);
    w.clear();
    expect(w.value(1616)).toBe(-Infinity);
  });
});
