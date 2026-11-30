// Can't-play message (#38): every cause a failure is sorted into, and the approved words for each (mockup 38-a).
import { expect, test } from "@playwright/test";
import {
  MEDIA_ERR_ABORTED,
  MEDIA_ERR_DECODE,
  MEDIA_ERR_NETWORK,
  MEDIA_ERR_SRC_NOT_SUPPORTED,
  MISSING_STATUS,
  needsCheck,
  playbackMessage,
  playedFormatName,
  problemFromMediaError,
  problemFromSigning,
} from "../src/lib/playback-problem-rules";

test("problemFromSigning: only the existence check's 410 is a missing file; any other failure can be retried", () => {
  expect(problemFromSigning(MISSING_STATUS)).toBe("missing");
  expect(problemFromSigning(null)).toBe("network"); // offline: fetch threw
  expect(problemFromSigning(500)).toBe("network"); // "Couldn't load the mix."
  expect(problemFromSigning(401)).toBe("network"); // session ended
  expect(problemFromSigning(404)).toBe("network"); // not visible (a revoked link) is never called "missing"
});

test("needsCheck: unsupported-source and decode errors ask storage; network and abort errors don't", () => {
  expect(needsCheck(MEDIA_ERR_SRC_NOT_SUPPORTED)).toBe(true); // a 404 or 403 looks like this too
  expect(needsCheck(MEDIA_ERR_DECODE)).toBe(true);
  expect(needsCheck(MEDIA_ERR_NETWORK)).toBe(false);
  expect(needsCheck(MEDIA_ERR_ABORTED)).toBe(false);
  expect(needsCheck(undefined)).toBe(false);
  expect(needsCheck(null)).toBe(false);
});

test("problemFromMediaError: network and abort errors, and unknown codes, are network", () => {
  expect(problemFromMediaError(MEDIA_ERR_NETWORK, null)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_ABORTED, 200)).toBe("network"); // the check isn't consulted
  expect(problemFromMediaError(undefined, null)).toBe("network");
  expect(problemFromMediaError(99, MISSING_STATUS)).toBe("network");
});

test("problemFromMediaError: an unsupported source or decode error is missing on a 410", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, MISSING_STATUS, "maybe")).toBe("missing");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, MISSING_STATUS, "probably")).toBe("missing");
});

test("problemFromMediaError: with the file there, the format when the browser says it can't play the type", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 200, "")).toBe("format");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 200)).toBe("format"); // not asked: nothing claimed
});

test("problemFromMediaError: with the file there, a decode error is the format even if the browser claims the type", () => {
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 200, "maybe")).toBe("format");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 200, "")).toBe("format");
});

test("problemFromMediaError: a browser that says it can play the type but refuses the source is retryable", () => {
  // Storage refusing a fresh URL (a bad or expired signature) is reported like this: not the format's fault.
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 200, "maybe")).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 204, "probably")).toBe("network");
});

test("problemFromMediaError: a check that failed itself (offline, 5xx, 404) leaves a retryable network problem", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, null)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 500)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 404)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 302)).toBe("network");
});

test("playedFormatName: the format each stored type plays as (an AIFF plays its FLAC copy, an M4A is AAC)", () => {
  expect(playedFormatName("audio/wav")).toBe("WAV");
  expect(playedFormatName("audio/flac")).toBe("FLAC");
  expect(playedFormatName("audio/aiff")).toBe("FLAC");
  expect(playedFormatName("audio/mpeg")).toBe("MP3");
  expect(playedFormatName("audio/aac")).toBe("AAC");
  expect(playedFormatName("audio/mp4")).toBe("AAC");
  expect(playedFormatName("audio/ogg")).toBeNull();
  expect(playedFormatName("")).toBeNull();
});

const v2 = (mimeType: string, studio: boolean) => ({ versionNumber: 2, mimeType, studio });

test("playbackMessage: network says couldn't load, and offers Try again (studio and client alike)", () => {
  const want = { headline: "Couldn't load v2.", detail: "Check your connection, then try again.", retry: true };
  expect(playbackMessage("network", v2("audio/wav", true))).toEqual(want);
  expect(playbackMessage("network", v2("audio/wav", false))).toEqual(want);
});

test("playbackMessage: a missing file tells the studio how to fix it, with no Try again", () => {
  expect(playbackMessage("missing", v2("audio/wav", true))).toEqual({
    headline: "v2's file is missing.",
    detail: "Upload this mix again as a new version, then delete v2 in Manage versions.",
    retry: false,
  });
});

test("playbackMessage: a missing file tells the client who can fix it, with no Try again", () => {
  expect(playbackMessage("missing", v2("audio/wav", false))).toEqual({
    headline: "v2 can't be played right now.",
    detail: "Its file is missing. Ask the studio to upload it again; other versions still play.",
    retry: false,
  });
});

test("playbackMessage: a format names what this browser can't play and suggests another, with no Try again", () => {
  const detail = "Open this page in Chrome or Safari to listen. You can still read and leave comments.";
  expect(playbackMessage("format", v2("audio/mp4", false))).toEqual({ headline: "This browser can't play AAC.", detail, retry: false });
  expect(playbackMessage("format", v2("audio/aiff", true)).headline).toBe("This browser can't play FLAC.");
  // A type we don't store: the version, never a wrong format name.
  expect(playbackMessage("format", v2("audio/ogg", true)).headline).toBe("This browser can't play v2.");
});
