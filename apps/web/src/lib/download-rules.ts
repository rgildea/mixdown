// Downloading a version's original (#92, mockup A). Shared by the download route (which signs the URL) and its tests.
// The file is exactly what was uploaded, byte for byte, under its original file name (RG, 2026-12-01): for an AIFF the
// original, never its FLAC playback copy (ADR 0021). Only the track's current version (#90) is offered; older versions
// wait for Delivery (#228).

/** Refused when the version asked for isn't (or is no longer) its track's current one. */
export const NOT_CURRENT = "Only the current version can be downloaded. Reload to get it.";

/** Refused when the project's clients get no downloads before release (Listen only or Preview, #427). */
export const DOWNLOADS_OFF = "The studio hasn't turned on downloads for this project.";

/**
 * A `Content-Disposition: attachment` value naming the download `filename` (RFC 6266). Two names, since browsers differ:
 * `filename*` carries the exact name, UTF-8 percent-encoded (RFC 8187), and `filename` an ASCII stand-in for any client
 * that ignores `filename*`, with each character it can't hold (non-ASCII, `"`, and `%`, which some browsers decode) as
 * `_`. Controls and path separators become `_` in both, so a name can never point into a folder; otherwise the name is
 * kept exactly (spaces too). A lone surrogate becomes U+FFFD (encodeURIComponent throws on one), and an empty name falls
 * back to `download`. The result is plain ASCII, so it is safe in a header and in a presigned URL's
 * `response-content-disposition`.
 */
export function attachmentDisposition(filename: string): string {
  const name = filename.toWellFormed().replace(/[\u0000-\u001f\u007f/\\]/g, "_") || "download";
  const ascii = name.replace(/[^\x20-\x7e]|["%]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
