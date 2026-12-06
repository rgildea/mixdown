// What a listener is hearing (#227): Lossless, 24-bit preview, or the codec, with the tooltip's words. ADR 0021: every
// upload plays as uploaded except an AIFF, which plays from a FLAC copy made in the browser (#305): bit-exact up to 24
// bits, a 24-bit preview above that. Pure, so unit/playback-label-rules.spec.ts covers every format and kind.
import { aiffDepthName } from "./audio-content";

/** What the label reads from a version: its stored type, and for an AIFF its copy's kind and its own format. */
export type PlaybackSource = {
  mime_type: string;
  playback_kind?: string | null;
  source_sample_format?: string | null;
  source_bits?: number | null;
};

/**
 * "32-bit float", "64-bit float" or "32-bit" (as the upload hint says it, #305), or null when the version has no
 * stored format (an AIFF saved before #227) or a malformed one.
 */
export function sourceDepth(v: Pick<PlaybackSource, "source_sample_format" | "source_bits">): string | null {
  const { source_sample_format: kind, source_bits: bits } = v;
  if ((kind !== "int" && kind !== "float") || typeof bits !== "number" || !Number.isSafeInteger(bits) || bits < 1 || bits > 64) {
    return null;
  }
  return aiffDepthName({ kind, bits });
}

export type PlaybackLabel = {
  /** The tag's word. */
  tag: string;
  /** Lossless and 24-bit preview read in the stronger text; a codec stays quiet (mockup 227-a). */
  strong: boolean;
  /** The tooltip's first line. */
  title: string;
  /** The tooltip's sentence. Same for the studio and the client. */
  text: string;
};

const LOSSY = (codec: string, article: string): PlaybackLabel => ({
  tag: codec,
  strong: false,
  title: `${codec}, compressed`,
  text: `The studio uploaded ${article} ${codec} file, so some detail was lost before it got here. Fine for notes on the mix, not for judging fine detail.`,
});

/**
 * The label for a version, from its stored `mime_type` (one canonical type per format, upload-rules.ts) and, for an
 * AIFF, its copy's `playback_kind`. Null when there's nothing true to say (an unknown type, or an AIFF with no copy),
 * so the player shows no tag rather than a wrong one.
 */
export function playbackLabel(v: PlaybackSource): PlaybackLabel | null {
  switch (v.mime_type) {
    case "audio/wav":
      return {
        tag: "Lossless",
        strong: true,
        title: "Lossless",
        text: "You're hearing the original WAV, exactly as the studio uploaded it. Nothing is compressed.",
      };
    case "audio/flac":
      return {
        tag: "Lossless",
        strong: true,
        title: "Lossless",
        text: "You're hearing the original FLAC, exactly as the studio uploaded it. FLAC is smaller than WAV with no loss.",
      };
    case "audio/aiff":
      if (v.playback_kind === "lossless") {
        return {
          tag: "Lossless",
          strong: true,
          title: "Lossless",
          text: "The studio uploaded an AIFF, which most browsers can't play. You're hearing a FLAC copy, checked to match it sample for sample.",
        };
      }
      if (v.playback_kind === "preview_24bit") {
        // AIFFs saved before #227 have no stored format: say only what's known.
        return {
          tag: "24-bit preview",
          strong: true,
          title: "24-bit preview",
          text: `The studio's file is ${sourceDepth(v) ?? "above 24 bits"}. You're hearing it rounded to 24 bits so every browser can play it: very close to the original, but not identical.`,
        };
      }
      return null;
    case "audio/mpeg":
      return LOSSY("MP3", "an");
    // An .m4a is checked on pick to hold AAC (#24; Apple Lossless is refused), so both play AAC.
    case "audio/aac":
    case "audio/mp4":
      return LOSSY("AAC", "an");
    default:
      return null;
  }
}

/**
 * The studio's note under the loudness line when making a 24-bit preview clipped samples (#305 counts them), with
 * the count and its noun split out so the player can set them in the stronger text. Null when there's no note.
 */
export function clipNote(
  v: Pick<PlaybackSource, "playback_kind" | "source_sample_format" | "source_bits"> & { playback_clipped_samples?: number | null },
): { file: string; clipped: string } | null {
  const n = v.playback_clipped_samples;
  if (v.playback_kind !== "preview_24bit" || typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) return null;
  // en-US grouping, so the server and every browser render the same text (no hydration mismatch).
  const depth = sourceDepth(v);
  return {
    file: depth ? `this ${depth} file` : "this file",
    clipped: `${n.toLocaleString("en-US")} ${n === 1 ? "sample" : "samples"} clipped`,
  };
}

/**
 * The tag on a Preview project (#427, mockup 427-client-preview): the client hears the 192 kbit/s AAC preview made by the
 * audio worker (ADR 0026), not the uploaded file, whatever its format.
 */
export const PREVIEW_LABEL: PlaybackLabel = {
  tag: "Preview 192k",
  strong: false,
  title: "Preview, 192 kbps AAC",
  text: "You're hearing a lower-quality preview until the studio releases the files. Fine for notes on the mix, not for judging fine detail.",
};
