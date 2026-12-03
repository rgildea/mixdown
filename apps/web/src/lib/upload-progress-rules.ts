// Upload progress away from the project page (#365, mockup A): the Projects row's bar and the header indicator with its
// panel. The queue (app/projects/track-uploads.tsx) keeps one entry per file of a project's current run of uploads;
// these turn them into the words the screens show.

/** One file in a project's current run: what it's doing, its size and how much of it is sent. */
export type RunFile = {
  state: "waiting" | "uploading" | "done" | "failed";
  /** Bytes to send (the file; an AIFF's playback copy counts once it's made). */
  size: number;
  /** Bytes sent so far: all of them once done. */
  loaded: number;
  /** The track's title, and the version it becomes (null: not known, e.g. a new track's first). */
  title: string;
  version: number | null;
};

/** A project's run, counted. */
export type RunProgress = {
  uploading: number;
  waiting: number;
  done: number;
  failed: number;
  /** Bytes sent and to send across the files still going or done (failed ones don't count). */
  loaded: number;
  total: number;
};

export function runProgress(files: readonly RunFile[]): RunProgress {
  const p: RunProgress = { uploading: 0, waiting: 0, done: 0, failed: 0, loaded: 0, total: 0 };
  for (const f of files) {
    if (f.state === "failed") {
      p.failed++;
      continue;
    }
    if (f.state === "done") p.done++;
    else if (f.state === "uploading") p.uploading++;
    else p.waiting++;
    p.total += f.size;
    p.loaded += f.state === "done" ? f.size : f.state === "uploading" ? Math.min(f.loaded, f.size) : 0;
  }
  return p;
}

/** Files still uploading or waiting. */
export const pendingCount = (p: RunProgress) => p.uploading + p.waiting;

/** 0…1 by bytes; 0 when there's nothing to send. */
export const runFraction = (p: RunProgress) => (p.total > 0 ? Math.min(1, p.loaded / p.total) : 0);

const percent = (p: RunProgress) => Math.floor(runFraction(p) * 100);

const tracks = (n: number) => `${n} ${n === 1 ? "track" : "tracks"}`;

/**
 * The Projects row while its project uploads (365-a-projects): "Uploading 2 of 5 tracks · 38%", where 2 counts the
 * files started (done or uploading now) and 5 every file of the run that hasn't failed. Null once none is pending: the
 * row's status comes back.
 */
export function rowUploadLabel(p: RunProgress): string | null {
  if (pendingCount(p) === 0) return null;
  const all = p.done + p.uploading + p.waiting;
  const started = p.done + p.uploading;
  return `Uploading ${started} of ${tracks(all)} · ${percent(p)}%`;
}

/** "58.1 of 152.6 MB", in the same units as the rows' upload progress (formatBytes). */
export function bytesOf(loaded: number, total: number): string {
  const MB = 1024 * 1024;
  if (total < MB) return `${Math.round(loaded / 1024)} of ${Math.max(1, Math.round(total / 1024))} KB`;
  return `${(loaded / MB).toFixed(1)} of ${(total / MB).toFixed(1)} MB`;
}

/**
 * A project's line in the panel (365-a-panel): while it uploads, "2 uploading, 3 waiting · 58.1 of 152.6 MB"; with a
 * failure, "1 upload failed" (with what's still going after it); once all is done, what was uploaded: "v3 of Tidewater
 * uploaded" for one new version, else "5 tracks uploaded".
 */
export function panelLine(files: readonly RunFile[]): { text: string; tone: "progress" | "done" | "failed" } {
  const p = runProgress(files);
  const failed = p.failed > 0 ? `${p.failed} ${p.failed === 1 ? "upload" : "uploads"} failed` : null;
  if (pendingCount(p) > 0) {
    const going = [p.uploading > 0 && `${p.uploading} uploading`, p.waiting > 0 && `${p.waiting} waiting`].filter(Boolean).join(", ");
    return { text: [going, bytesOf(p.loaded, p.total), failed].filter(Boolean).join(" · "), tone: "progress" };
  }
  if (failed) return { text: failed, tone: "failed" };
  const done = files.filter((f) => f.state === "done");
  const one = done.length === 1 ? done[0] : null;
  return { text: one && one.version !== null ? `v${one.version} of ${one.title} uploaded` : `${tracks(done.length)} uploaded`, tone: "done" };
}

/** The header indicator (365-a-elsewhere, -failed): what it says, or null when it isn't shown. */
export type Indicator = { tone: "progress" | "failed" | "done"; label: string; short: string; fraction: number | null };

/**
 * The indicator for the projects that aren't on screen: red "1 upload failed" while any failure there is unseen (until
 * its project is opened), else "Uploading 5 tracks" ("Uploading 5" on a phone) with a bar while any file is pending,
 * else "Uploaded" while `justDone` (the few seconds after the last one finished), else nothing.
 */
export function indicator(runs: readonly (readonly RunFile[])[], { justDone }: { justDone: boolean }): Indicator | null {
  const all = runProgress(runs.flat());
  if (all.failed > 0) {
    const label = `${all.failed} ${all.failed === 1 ? "upload" : "uploads"} failed`;
    return { tone: "failed", label, short: label, fraction: null };
  }
  const n = pendingCount(all);
  if (n > 0) return { tone: "progress", label: `Uploading ${tracks(n)}`, short: `Uploading ${n}`, fraction: runFraction(all) };
  return justDone ? { tone: "done", label: "Uploaded", short: "Uploaded", fraction: null } : null;
}
