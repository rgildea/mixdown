// Can't-play message (#38): every cause a failure is sorted into, and the approved words for each (mockup 38-a).
import { expect, test } from "@playwright/test";
import {
  MEDIA_ERR_ABORTED,
  MEDIA_ERR_DECODE,
  MEDIA_ERR_NETWORK,
  MEDIA_ERR_SRC_NOT_SUPPORTED,
  MISSING_STATUS,
  NOT_READY_STATUS,
  needsCheck,
  playbackMessage,
  playedFormatName,
  problemFromMediaError,
  problemFromSigning,
} from "../src/lib/playback-problem-rules";

test("problemFromSigning: the existence check's 410 is a missing file", () => {
  expect(problemFromSigning(MISSING_STATUS)).toBe("missing");
});

test("problemFromSigning: a 409 is a preview not made yet (#427), worth trying again later", () => {
  expect(problemFromSigning(NOT_READY_STATUS)).toBe("preparing");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, NOT_READY_STATUS)).toBe("preparing");
  expect(playbackMessage("preparing", { versionNumber: 3, mimeType: "audio/wav", studio: false })).toEqual({
    headline: "v3 isn't ready to play yet.",
    detail: "Its preview is still being made. Try again in a minute.",
    retry: true,
  });
});

test("problemFromSigning: an ended session (401) or a link or version gone (404) needs a reload, not a retry", () => {
  expect(problemFromSigning(401)).toBe("reload");
  expect(problemFromSigning(404)).toBe("reload"); // never called "missing": not visible isn't the same
});

test("problemFromSigning: offline or a server error is worth trying again", () => {
  expect(problemFromSigning(null)).toBe("network"); // fetch threw
  expect(problemFromSigning(500)).toBe("network"); // "Couldn't load the mix."
  expect(problemFromSigning(403)).toBe("network");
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
  expect(problemFromMediaError(MEDIA_ERR_ABORTED, 200, true)).toBe("network"); // the check isn't consulted
  expect(problemFromMediaError(undefined, null)).toBe("network");
  expect(problemFromMediaError(99, MISSING_STATUS)).toBe("network");
});

test("problemFromMediaError: an unsupported source or decode error is missing on a 410", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, MISSING_STATUS)).toBe("missing");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, MISSING_STATUS)).toBe("missing");
});

test("problemFromMediaError: with the file there and its bytes fetched, an unsupported source or decode error is the format", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 200, true)).toBe("format");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 204, true)).toBe("format");
});

test("problemFromMediaError: with the file there but its bytes not fetched (storage, CORS, a blocker), it's retryable", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 200, false)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 200)).toBe("network"); // not tried: nothing proved
});

test("problemFromMediaError: a check that failed itself (offline, 5xx) is retryable; a 401 or 404 needs a reload", () => {
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, null)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 500)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 302)).toBe("network");
  expect(problemFromMediaError(MEDIA_ERR_SRC_NOT_SUPPORTED, 404)).toBe("reload");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 401)).toBe("reload");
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

test("playbackMessage: a refused session or link says to reload the page, with no Try again", () => {
  const want = { headline: "Couldn't load v2.", detail: "Reload the page to keep listening.", retry: false };
  expect(playbackMessage("reload", v2("audio/wav", true))).toEqual(want);
  expect(playbackMessage("reload", v2("audio/wav", false))).toEqual(want);
});

test("problemFromMediaError: with the file there and its bytes fetched, a decode error is a damaged file", () => {
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 200, true)).toBe("damaged");
  expect(problemFromMediaError(MEDIA_ERR_DECODE, 200, false)).toBe("network");
});

test("playbackMessage: a damaged file tells the studio to upload it again, the client who can, with no Try again", () => {
  expect(playbackMessage("damaged", v2("audio/wav", true))).toEqual({
    headline: "v2's file can't be played.",
    detail: "It may be damaged. Upload this mix again as a new version, then delete v2 in Manage versions.",
    retry: false,
  });
  expect(playbackMessage("damaged", v2("audio/wav", false))).toEqual({
    headline: "v2 can't be played right now.",
    detail: "Its file may be damaged. Ask the studio to upload it again; other versions still play.",
    retry: false,
  });
});

test("playbackMessage: WAV or MP3 a browser won't open is a damaged file: they play in every supported browser", () => {
  expect(playbackMessage("format", v2("audio/wav", true))).toEqual(playbackMessage("damaged", v2("audio/wav", true)));
  expect(playbackMessage("format", v2("audio/mpeg", false))).toEqual(playbackMessage("damaged", v2("audio/mpeg", false)));
  expect(playbackMessage("format", v2("audio/flac", false)).headline).toBe("This browser can't play FLAC.");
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
  const detail = "Try another browser to listen. You can still read and leave comments.";
  expect(playbackMessage("format", v2("audio/mp4", false))).toEqual({ headline: "This browser can't play AAC.", detail, retry: false });
  expect(playbackMessage("format", v2("audio/aiff", true)).headline).toBe("This browser can't play FLAC.");
  // A type we don't store: the version, never a wrong format name.
  expect(playbackMessage("format", v2("audio/ogg", true)).headline).toBe("This browser can't play v2.");
});
