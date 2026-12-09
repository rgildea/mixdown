// Extra files in a delivery (#358, ADR 0025): stems, artwork, PDFs, a DDP image, any file. Shared by the browser (early,
// friendly errors) and the server (enforcement before signing); the database refuses past the caps too (MX413,
// add_delivery_file). Pure, so every edge case has a unit test.

/** Up to 2 GB each (2^31 bytes, as `delivery_files.size_bytes` allows). */
export const MAX_DELIVERY_FILE_BYTES = 2 * 1024 ** 3;
/** Up to 20 GB for the files in a project's list (add_delivery_file). */
export const MAX_DELIVERY_FILES_BYTES = 20 * 1024 ** 3;
/** Every extra file is stored and signed with one type: it's only ever downloaded, never played or shown inline. */
export const DELIVERY_FILE_TYPE = "application/octet-stream";
/** The database's refusal past either cap. */
export const DELIVERY_FILE_TOO_BIG = "MX413";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** The size as the screens say it (mockup B): KB, MB (one decimal under 10 MB), or GB with one decimal. */
export function formatSize(n: number): string {
  if (n <= 0) return "0 KB";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 10 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n < 1024 ** 3) return `${Math.round(n / 1024 / 1024)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export type DeliveryFileCheck = { ok: true } | { ok: false; error: string };

/**
 * Whether a file can be an extra file: any type, a name a download can carry (1 to 255 characters, no control
 * characters or slashes, as the table allows), not empty, up to 2 GB. `listed` is the bytes already in the project's
 * list (and on their way), without a file this one replaces; together they can be up to 20 GB.
 */
export function checkDeliveryFile(file: { name: unknown; size: unknown }, listed = 0): DeliveryFileCheck {
  if (typeof file.name !== "string" || typeof file.size !== "number" || !Number.isSafeInteger(file.size)) {
    return { ok: false, error: "Invalid file." };
  }
  const name = file.name;
  // A name the table refuses: no browser gives one, but a Server Action's input is anyone's.
  if (name.length === 0 || name.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(name)) {
    return { ok: false, error: "That file name can't be used. Rename the file and try again." };
  }
  if (file.size <= 0) return { ok: false, error: `${name} is empty.` };
  if (file.size > MAX_DELIVERY_FILE_BYTES) {
    return { ok: false, error: `${name} is ${formatSize(file.size)}. Each file can be up to 2 GB: split it into smaller zips.` };
  }
  if (listed + file.size > MAX_DELIVERY_FILES_BYTES) {
    return {
      ok: false,
      error: `${name} is ${formatSize(file.size)}, and only ${formatSize(Math.max(0, MAX_DELIVERY_FILES_BYTES - listed))} of the project's 20 GB for extra files is left.`,
    };
  }
  return { ok: true };
}

/** The folder of a project's extra files in storage (ADR 0003): `{workspace_id}/{project_id}/files/`. */
export const deliveryFilePrefix = (project: { workspace_id: string; id: string }) => `${project.workspace_id}/${project.id}/files/`;

/** Whether `key` is one this project's upload could have been issued: its folder, then a uuid. */
export function isDeliveryFileKey(key: unknown, project: { workspace_id: string; id: string }): key is string {
  if (typeof key !== "string" || !key.startsWith(deliveryFilePrefix(project))) return false;
  return new RegExp(`^${UUID}$`).test(key.slice(deliveryFilePrefix(project).length));
}

/** The bytes a file of this name would stop counting, replacing it in the list (replaced, not versioned). */
export function replacedBytes(files: readonly { name: string; size: number }[], name: string): number {
  return files.filter((f) => f.name === name).reduce((n, f) => n + f.size, 0);
}

/**
 * "About 3 min left." once an upload has run long enough to say (5 s, and some bytes), from its average rate so far;
 * null before that or once done. Rounded up: under a minute reads in seconds (tens), above in whole minutes.
 */
export function timeLeft(loaded: number, total: number, elapsedMs: number): string | null {
  if (elapsedMs < 5_000 || loaded <= 0 || loaded >= total) return null;
  const seconds = ((total - loaded) / loaded) * (elapsedMs / 1000);
  if (seconds < 60) return `About ${Math.max(10, Math.ceil(seconds / 10) * 10)} s left.`;
  return `About ${Math.ceil(seconds / 60)} min left.`;
}

/** The Extra files header: "2.4 GB of 20 GB", and ", 1.1 GB still uploading" while files go up. */
export function capLine(listedBytes: number, uploadingLeft: number): string {
  const total = `${listedBytes > 0 ? formatSize(listedBytes) : "0 GB"} of 20 GB`;
  return uploadingLeft > 0 ? `${total}, ${formatSize(uploadingLeft)} still uploading` : total;
}

/** One row of the extra files list on the release page (#584): a file going up (or failed), or one in the list. */
export type ExtraFileRow<U, F> = { kind: "upload"; upload: U } | { kind: "listed"; file: F } | { kind: "finishing"; upload: U };

/**
 * The extra files list in the order the files were added (#584, finding 3 of #541): the stored files this visit didn't
 * add (in the stored order), then each name added this visit, in the order it was first added, at one place whatever
 * its state: its uploads (going up, waiting, failed), its stored row once no upload of it is going (a failed re-upload
 * of a stored name shows both), or, in `finishing`, its last upload as "Finishing…" while the page fetches the row it
 * just became. `going` says which uploads are still going up or waiting.
 */
export function extraFileRows<U extends { name: string }, F extends { name: string }>(
  listed: readonly F[],
  uploads: readonly U[],
  added: readonly { name: string; last: U }[],
  going: (u: U) => boolean,
  finishing: ReadonlySet<string> = new Set(),
): ExtraFileRow<U, F>[] {
  const names = new Set(added.map((a) => a.name));
  const rows: ExtraFileRow<U, F>[] = listed.filter((f) => !names.has(f.name)).map((file) => ({ kind: "listed", file }));
  for (const a of added) {
    const ups = uploads.filter((u) => u.name === a.name);
    rows.push(...ups.map((upload) => ({ kind: "upload" as const, upload })));
    if (ups.some(going)) continue;
    const file = listed.find((f) => f.name === a.name);
    if (file) rows.push({ kind: "listed", file });
    else if (ups.length === 0 && finishing.has(a.name)) rows.push({ kind: "finishing", upload: a.last });
  }
  // Anything going up that this visit didn't see added (not expected: the list is told of every add).
  rows.push(...uploads.filter((u) => !names.has(u.name)).map((upload) => ({ kind: "upload" as const, upload })));
  return rows;
}

/**
 * The project page's line about extra files waiting (#576, mockup A): the files in the list that the active delivery
 * doesn't carry, with their size, opening the Extra files dialog. Before any release (`delivered` false) that's the
 * whole list, "ready for release"; with a delivery out, only files added since, "waits for the next release". Null when
 * nothing waits.
 */
export function waitingFilesLine(files: readonly { size: number; released: boolean }[], delivered: boolean): string | null {
  const waiting = files.filter((f) => !f.released);
  if (waiting.length === 0) return null;
  const bytes = waiting.reduce((n, f) => n + f.size, 0);
  const one = waiting.length === 1;
  const what = `${waiting.length} extra ${one ? "file" : "files"}`;
  const verb = delivered ? `${one ? "waits" : "wait"} for the next release` : "ready for release";
  return `${what} ${verb} · ${formatSize(bytes)}`;
}
