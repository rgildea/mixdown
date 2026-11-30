// The WAV scan reads the file in small slices and yields between them (ADR 0010), so a long mix never
// pauses the tab for long. The E2E budget in waveform.serial.spec.ts is loose for CI runner noise (#173);
// this pins the slice size itself, which doesn't depend on how fast the machine is.
import { expect, test } from "@playwright/test";
import { decodedBytes, scanAudio } from "../src/lib/scan-audio";

/** A silent 24-bit stereo 48 kHz WAV with `dataBytes` of samples. */
function silentWav(dataBytes: number): File {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + dataBytes, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 6, 28); h.writeUInt16LE(6, 32); h.writeUInt16LE(24, 34);
  h.write("data", 36); h.writeUInt32LE(dataBytes, 40);
  return new File([h, new Uint8Array(dataBytes)], "mix.wav", { type: "audio/wav" });
}

test("a WAV is read in slices of at most 4 MB, not in one piece", async () => {
  const dataBytes = 48000 * 6 * 40; // 40 s, ~11 MB
  const sizes: number[] = [];
  const slice = Blob.prototype.slice;
  Blob.prototype.slice = function (start?: number, end?: number, type?: string) {
    const part = slice.call(this, start, end, type);
    sizes.push(part.size);
    return part;
  };
  try {
    const result = await scanAudio(silentWav(dataBytes));
    expect(result?.durationMs).toBe(40_000);
  } finally {
    Blob.prototype.slice = slice;
  }
  // 4 MB took 50–60 ms per slice in spike #73 before the loudness filters doubled the work; 2 MB today.
  expect(Math.max(...sizes)).toBeLessThanOrEqual(4 * 1024 * 1024);
  expect(sizes.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(dataBytes); // every sample was read
});

test("the decoded-size estimate counts every channel, and never fewer than two (#24)", () => {
  const MB = 1024 * 1024;
  // 14 min of stereo fits the 300 MB cap; the same length in 5.1 is three times that, so it gets no waveform.
  expect(decodedBytes(14 * 60, 2) / MB).toBeLessThan(300);
  expect(decodedBytes(14 * 60, 6)).toBe(3 * decodedBytes(14 * 60, 2));
  expect(decodedBytes(14 * 60, 6) / MB).toBeGreaterThan(300);
  expect(decodedBytes(60, 1)).toBe(decodedBytes(60, 2));
});
