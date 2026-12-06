// When a version can't play (#38): what went wrong, and what the player says about it (mockup 38-a). Pure, so
// unit/playback-problem-rules.spec.ts covers every cause; playback-deck.ts decides when, this decides what.

/**
 * Why a version can't play.
 * - `network`: the audio or its URL couldn't be fetched (offline, a failed or refused signing request). A retry can help.
 * - `missing`: storage has no file for it (the playback route's existence check answered 410).
 * - `format`: the file is there and this browser fetched it, but won't open it (an unsupported source).
 * - `damaged`: the file is there and this browser opened it, but couldn't decode it: most likely the file itself.
 * - `reload`: signing was refused for this page (the session ended, the link was revoked or the version deleted): a
 *   retry from this page can't help, a reload can.
 * - `preparing`: a client on a Preview project, and this version's preview isn't made yet (#427): never the original
 *   instead. A retry in a minute can help.
 */
export type PlaybackProblem = "network" | "missing" | "format" | "damaged" | "reload" | "preparing";

/** The playback route's answer when its existence check (`?check=1`) finds no file in storage. */
export const MISSING_STATUS = 410;

/** The playback route's answer when the caller may hear only a preview that isn't made yet (#427). */
export const NOT_READY_STATUS = 409;

// HTMLMediaElement's MediaError codes (HTML spec). Spelled out here so the rules don't need a browser.
export const MEDIA_ERR_ABORTED = 1;
export const MEDIA_ERR_NETWORK = 2;
export const MEDIA_ERR_DECODE = 3;
export const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

/**
 * A failed request for a signed URL: `status` is the response's, or null when the request itself failed (offline).
 * A 410 from the existence check means the file is missing; a 409 that its preview isn't made yet; a 401 or 404 that this page's session or link no longer
 * reaches it; anything else (offline, 5xx) is worth trying again.
 */
export function problemFromSigning(status: number | null): PlaybackProblem {
  if (status === MISSING_STATUS) return "missing";
  if (status === NOT_READY_STATUS) return "preparing";
  if (status === 401 || status === 404) return "reload";
  return "network";
}

/**
 * True when an element's error can't be told apart without asking storage: browsers report a 404 (and an expired URL's
 * 403) as SRC_NOT_SUPPORTED, the same code as a format they can't play, and some report a truncated file as DECODE.
 * Network and abort errors are already clear (and unknown codes are treated as network: a retry is harmless).
 */
export function needsCheck(code: number | null | undefined): boolean {
  return code === MEDIA_ERR_SRC_NOT_SUPPORTED || code === MEDIA_ERR_DECODE;
}

/**
 * An element's error, given what the existence check answered for a `needsCheck` code (its status, null if it failed)
 * and whether this browser could then fetch the first bytes of a URL signed just now (`fetched`). Storage has the file
 * and the browser got its bytes but still won't open it: the format. A browser that couldn't fetch it (storage refusing
 * it, CORS, a blocker, a dropped connection: browsers report all of these like a format they can't play) is worth a
 * retry, as is a check that failed itself.
 */
export function problemFromMediaError(
  code: number | null | undefined,
  checkStatus: number | null,
  fetched = false,
): PlaybackProblem {
  if (!needsCheck(code)) return "network";
  if (checkStatus === null) return "network";
  if (checkStatus >= 200 && checkStatus < 300) {
    if (!fetched) return "network";
    // A decode error comes after the browser recognised the format: the bytes are the problem, not the browser.
    return code === MEDIA_ERR_DECODE ? "damaged" : "format";
  }
  return problemFromSigning(checkStatus);
}

/**
 * What a browser that can't play a version can't play, in the listener's words: the format it's served in (an AIFF
 * plays from its FLAC copy, ADR 0021; an M4A is AAC in an MP4 box). Null for a type we don't store.
 */
export function playedFormatName(mimeType: string): string | null {
  switch (mimeType) {
    case "audio/wav":
      return "WAV";
    case "audio/flac":
    case "audio/aiff":
      return "FLAC";
    case "audio/mpeg":
      return "MP3";
    case "audio/aac":
    case "audio/mp4":
      return "AAC";
    default:
      return null;
  }
}

/** Types every supported browser plays (unlike AAC, M4A or FLAC, which depend on the browser and its system). */
const PLAYS_EVERYWHERE = new Set(["audio/wav", "audio/mpeg"]);

export type PlaybackMessage = {
  /** The line beside the warning icon, inside the waveform well. */
  headline: string;
  /** The second line: what to do about it. */
  detail: string;
  /** Show Try again: only where a retry could help (mockup 38-a). */
  retry: boolean;
};

/**
 * The words for a problem (approved mockup 38-a). `studio` is the studio's own project page, which can fix a missing
 * file; the client is told who can.
 */
export function playbackMessage(
  problem: PlaybackProblem,
  v: { versionNumber: number; mimeType: string; studio: boolean },
): PlaybackMessage {
  const n = `v${v.versionNumber}`;
  switch (problem) {
    case "missing":
      return v.studio
        ? {
            headline: `${n}'s file is missing.`,
            detail: `Upload this mix again as a new version, then delete ${n} in Manage versions.`,
            retry: false,
          }
        : {
            headline: `${n} can't be played right now.`,
            detail: "Its file is missing. Ask the studio to upload it again; other versions still play.",
            retry: false,
          };
    case "format": {
      // WAV and MP3 play in every browser we support: one that won't open them is a damaged file, not the browser.
      if (PLAYS_EVERYWHERE.has(v.mimeType)) return playbackMessage("damaged", v);
      const format = playedFormatName(v.mimeType);
      return {
        headline: format ? `This browser can't play ${format}.` : `This browser can't play ${n}.`,
        // Never names a browser: the listener may already be in it (Ryan, PR #321 review).
        detail: "Try another browser to listen. You can still read and leave comments.",
        retry: false,
      };
    }
    case "damaged":
      return v.studio
        ? {
            headline: `${n}'s file can't be played.`,
            detail: `It may be damaged. Upload this mix again as a new version, then delete ${n} in Manage versions.`,
            retry: false,
          }
        : {
            headline: `${n} can't be played right now.`,
            detail: "Its file may be damaged. Ask the studio to upload it again; other versions still play.",
            retry: false,
          };
    case "network":
      return { headline: `Couldn't load ${n}.`, detail: "Check your connection, then try again.", retry: true };
    case "reload":
      return { headline: `Couldn't load ${n}.`, detail: "Reload the page to keep listening.", retry: false };
    case "preparing":
      return { headline: `${n} isn't ready to play yet.`, detail: "Its preview is still being made. Try again in a minute.", retry: true };
  }
}
