// Upload rules shared by the browser (early, friendly errors) and the server (enforcement).
// ADR 0003: WAV, AIFF (#305), FLAC, MP3, AAC or M4A (#24), at most 500 MB.

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
/**
 * The largest FLAC playback copy the server accepts (#305). Incompressible audio (noise, heavy limiting) is stored
 * verbatim, and FLAC's frame headers and seek table then make the copy a fraction of a percent larger than the AIFF's
 * PCM, so an AIFF just under the limit must not be refused for its copy. 1% + 1 MiB is far more than that overhead.
 */
export const MAX_COPY_BYTES = MAX_UPLOAD_BYTES + MAX_UPLOAD_BYTES / 100 + 1024 * 1024;

/** Canonical MIME type per accepted extension. Browsers disagree on MIME types (audio/wav, audio/x-wav, audio/wave,
 * audio/x-flac, audio/x-m4a, audio/mp4a-latm, or empty), so we go by extension and always store and sign the
 * canonical type. `mix_versions.mime_type` allows these. An AIFF also gets a FLAC playback copy (ADR 0021, #305). */
const TYPES = {
  wav: "audio/wav",
  aiff: "audio/aiff",
  aif: "audio/aiff",
  flac: "audio/flac",
  mp3: "audio/mpeg",
  aac: "audio/aac",
  m4a: "audio/mp4",
} as const;
export type UploadExt = keyof typeof TYPES;
/** Every accepted extension, e.g. for checking a stored object's key (version delete). */
export const UPLOAD_EXTS = Object.keys(TYPES) as UploadExt[];
export type UploadContentType = (typeof TYPES)[UploadExt];

/** The file picker's filter: every extension, plus the MIME types browsers report for them (some pickers filter by type). */
export const ACCEPT_ATTR = [
  ".wav,.aiff,.aif,.flac,.mp3,.aac,.m4a",
  "audio/wav,audio/x-wav,audio/aiff,audio/x-aiff,audio/flac,audio/x-flac,audio/mpeg,audio/aac,audio/x-aac,audio/mp4,audio/x-m4a",
].join(",");

/** The formats as people name them, for the hint and the errors. */
export const FORMATS_TEXT = "WAV, AIFF, FLAC, MP3, AAC or M4A";

/** What each extension is called in messages. */
export const FORMAT_NAME: Record<UploadExt, string> = { wav: "WAV", aiff: "AIFF", aif: "AIFF", flac: "FLAC", mp3: "MP3", aac: "AAC", m4a: "M4A" };

export type UploadCheck =
  | { ok: true; contentType: UploadContentType; ext: UploadExt }
  | { ok: false; error: string };

export function checkUpload(file: { name: unknown; size: unknown }): UploadCheck {
  // Server Actions receive untrusted input: validate types, not just values.
  if (typeof file.name !== "string" || typeof file.size !== "number" || !Number.isSafeInteger(file.size)) {
    return { ok: false, error: "Invalid file." };
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  // hasOwn, not `in`: `"constructor" in TYPES` is true via the prototype chain.
  if (!Object.hasOwn(TYPES, ext)) {
    return { ok: false, error: `Only ${FORMATS_TEXT} files can be uploaded.` };
  }
  if (file.size <= 0) return { ok: false, error: "That file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) {
    const mb = Math.ceil(file.size / 1024 / 1024); // up, so 500 MB + 1 byte reads "501 MB", not "500 MB"
    return { ok: false, error: `That file is ${mb} MB. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` };
  }
  const key = ext as UploadExt;
  return { ok: true, contentType: TYPES[key], ext: key };
}

/** Whether a version of this type plays from a FLAC copy (ADR 0021): only AIFF, which Chrome and Firefox can't play. */
export const needsPlaybackCopy = (contentType: string) => contentType === "audio/aiff";

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
