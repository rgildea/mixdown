import "client-only";
import { useId, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Tag, cx } from "@/components/ui";
import { DropFeedback, filesLabel, useFileDrop } from "@/components/file-drop";
import { barClass, isBusy } from "@/components/version-upload";
import { RETRY_DELAYS_MS } from "@/lib/upload-retry-rules";
import { capLine, extraFileRows, formatSize } from "@/lib/delivery-file-rules";
import { removeDeliveryFile } from "@/app/delivery-file-actions";
import { useUploadQueue, type DeliveryFileUpload } from "@/app/projects/track-uploads";
import { FileIcon } from "@/components/file-icon";
import { FileHashes } from "@/components/file-hashes";
import { useHydrated } from "@/components/use-hydrated";

/** An extra file in the project's list, as the page read it. */
export type ListedFile = {
  id: string;
  name: string;
  size: number;
  sha256: string;
  /** In the Extra files dialog with a delivery out (#576): whether that delivery lists it (Released) or not (Next release). */
  released?: boolean;
};

/** Puts files in the app-wide queue as the project's extra files, each replacing a listed file of its name. */
export function addExtraFiles(queue: ReturnType<typeof useUploadQueue>, projectId: string, listed: readonly ListedFile[], files: File[]) {
  if (files.length > 0) queue.addDeliveryFiles(projectId, files, listed.map((f) => ({ name: f.name, size: f.size })));
}

/** Whether any of the project's extra files is still going up or waiting: Release waits for them. */
export function useExtrasUploading(projectId: string): boolean {
  return useUploadQueue()
    .deliveryFiles(projectId)
    .some((u) => u.phase.name === "idle" || isBusy(u.phase));
}

// Extra files on the release page (#358, mockup B approved by RG 2026-12-05 in PR #545), between Tracks and Payment:
// a drop zone (a drop anywhere on the page counts) and "choose files", the list's total against 20 GB, then one row per
// file: uploading (bar, bytes, time left, Cancel), retrying (#21), failed (Try again, Dismiss), refused before it started
// (over 2 GB or 20 GB: the error names the file and the cap, Dismiss), and done (size, SHA-256, Remove). Uploads run
// in the app-wide queue, so they carry on if the engineer goes back to the project. Remove on a file the active
// delivery lists leaves it out of the next release and keeps it for that delivery (remove_delivery_file). Rows keep the
// order the files were added in, while they go up and after (#584): the stored list is in the order each one finished.
// In the project's Extra files dialog (#576, mockup A) it's the same list with `inDialog`: the dialog takes the drops
// (a drop on it must not reach the project page's own drop, which adds tracks), so the page-wide drop is off, and the
// heading is the dialog's; `note` says when the files go out.
export function ExtraFiles({
  projectId,
  listed,
  disabled,
  inDialog,
}: {
  projectId: string;
  listed: ListedFile[];
  disabled: boolean;
  inDialog?: { note: string; dragging: boolean };
}) {
  const queue = useUploadQueue();
  const uploads = queue.deliveryFiles(projectId);
  const inputId = useId();
  // The picker works once hydrated: before that, a pick would be lost (#787).
  const hydrated = useHydrated();
  const add = (files: File[]) => addExtraFiles(queue, projectId, listed, files);
  const drag = useFileDrop({ enabled: !disabled && !inDialog, onDrop: (files) => add(files) });
  const highlight = drag !== null || (inDialog?.dragging ?? false);

  // The header's total: the stored list plus what is going up (each replacing a stored file of its name), and how much
  // of it is still to send.
  const isGoing = (u: DeliveryFileUpload) => u.phase.name === "idle" || isBusy(u.phase);
  const going = uploads.filter(isGoing);
  const goingNames = new Set(going.map((u) => u.name));
  const listedBytes = listed.filter((f) => !goingNames.has(f.name)).reduce((n, f) => n + f.size, 0) + going.reduce((n, u) => n + u.size, 0);
  const left = going.reduce((n, u) => n + u.size - (u.phase.name === "uploading" ? u.phase.loaded : u.phase.name === "finishing" ? u.size : 0), 0);

  // Each name added this visit, in the order first added, with its last upload state and the list as it was then: an
  // upload that ends leaves the queue before the refreshed list has its row, so it shows "Finishing…" until that lands.
  const [added, setAdded] = useState<Added[]>([]);
  const next = noteAdded(added, uploads, listed);
  if (next !== added) setAdded(next);
  const finishing = new Set(added.filter((a) => a.last.phase.name === "finishing" && a.listed === listed).map((a) => a.name));
  const rows = extraFileRows(listed, uploads, added, isGoing, finishing);

  return (
    <section
      aria-labelledby={`${inputId}-h`}
      className={cx("flex flex-col gap-3", !inDialog && "border-t border-line px-5 py-5")}
      data-testid="extra-files"
    >
      <DropFeedback drag={drag} badge={`Add ${filesLabel(drag?.count ?? null) || "files"} to the extra files`} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {inDialog ? (
          <h3 id={`${inputId}-h`} className="text-sm font-medium">
            {inDialog.note}
          </h3>
        ) : (
          <h2 id={`${inputId}-h`} className="font-medium">
            Extra files <span className="font-normal text-subtle">(optional)</span>
          </h2>
        )}
        <span className="font-mono text-xs text-subtle" data-testid="extra-files-total">
          {capLine(listedBytes, left)}
        </span>
      </div>
      <div
        className={cx(
          // The file input is visually hidden, so its focus ring would be invisible: the zone draws it instead (#689).
          "flex flex-col items-center gap-1 rounded-card border border-dashed px-4 py-4 text-center",
          "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus-ring",
          highlight ? "border-primary bg-accent-surface" : "border-line-strong bg-surface-sunken",
        )}
      >
        <p className="text-sm text-muted">
          {inDialog ? "Drop files here" : "Drop stems, artwork, PDFs or a DDP here"}, or{" "}
          <label htmlFor={inputId} className="cursor-pointer text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground">
            choose files
          </label>
        </p>
        <p className="text-xs text-subtle">Any type, up to 2 GB each. Clients download them as they are.</p>
        <input
          id={inputId}
          type="file"
          multiple
          disabled={disabled || !hydrated}
          className="sr-only"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            add(files);
          }}
        />
      </div>
      {rows.length > 0 && (
        <ul className="flex flex-col" aria-label="Extra files">
          {rows.map((r) =>
            r.kind === "listed" ? (
              <ListedRow key={r.file.id} file={r.file} disabled={disabled} />
            ) : (
              <UploadRow key={r.upload.id} upload={r.upload} finished={r.kind === "finishing"} />
            ),
          )}
        </ul>
      )}
      <FileHashes files={listed} />
    </section>
  );
}

type Added = { name: string; last: DeliveryFileUpload; listed: readonly ListedFile[] };

/** `added` with any new name appended and each name's latest upload state; the same array when nothing changed. */
function noteAdded(added: Added[], uploads: readonly DeliveryFileUpload[], listed: readonly ListedFile[]): Added[] {
  let out = added;
  for (const u of uploads) {
    const i = out.findIndex((a) => a.name === u.name);
    if (i === -1) out = [...out, { name: u.name, last: u, listed }];
    else if (out[i].last.id !== u.id || out[i].last.phase.name !== u.phase.name) out = out.map((a, j) => (j === i ? { name: u.name, last: u, listed } : a));
  }
  return out;
}

function Row({ name, tag = null, action, children }: { name: string; tag?: ReactNode; action: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3 border-t border-line py-3" data-testid="extra-file">
      <span className="mt-0.5 shrink-0 text-subtle">
        <FileIcon />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-mono text-sm" title={name}>
              {name}
            </span>
            {tag}
          </span>
          <span className="shrink-0">{action}</span>
        </span>
        {children}
      </span>
    </li>
  );
}

/** A file going up, waiting or failed; `finished`: its upload ended and the page is fetching the stored row. */
function UploadRow({ upload: u, finished = false }: { upload: DeliveryFileUpload; finished?: boolean }) {
  const queue = useUploadQueue();
  const p = finished ? ({ name: "finishing" } as const) : u.phase;
  if (p.name === "error") {
    return (
      <Row
        name={u.name}
        action={
          <span className="flex gap-3">
            {p.retryable && (
              <Button variant="subtle-link" onClick={() => queue.retryDeliveryFile(u.id)}>
                Try again
              </Button>
            )}
            <Button variant="subtle-link" onClick={() => queue.dropDeliveryFile(u.id)}>
              Dismiss
            </Button>
          </span>
        }
      >
        <p className="rounded-control border border-danger-line bg-danger-surface px-3 py-2 text-sm text-danger-strong" role="status">
          {p.message}
        </p>
      </Row>
    );
  }
  const cancel = (
    <Button variant="subtle-link" onClick={() => queue.dropDeliveryFile(u.id)}>
      Cancel
    </Button>
  );
  const loaded = p.name === "uploading" ? p.loaded : p.name === "finishing" ? u.size : 0;
  const pct = Math.floor((loaded / u.size) * 100);
  let line: string;
  if (p.name === "idle") line = "Waiting to upload…";
  else if (p.name === "preparing") line = "Reading the file…";
  else if (p.name === "finishing") line = "Finishing…";
  else if (p.name === "uploading" && p.retry)
    line = `Retrying (${p.retry} of ${RETRY_DELAYS_MS.length}): the connection dropped, so this file is starting again. ${formatSize(loaded)} of ${formatSize(u.size)}.`;
  else {
    const eta = p.name === "uploading" ? p.timeLeft : null;
    line = `Uploading… ${formatSize(loaded)} of ${formatSize(u.size)} (${pct}%).${eta ? ` ${eta}` : ""}`;
  }
  return (
    <Row name={u.name} action={finished ? null : cancel}>
      <progress aria-label={`${u.name} upload progress`} value={loaded} max={u.size} className={barClass} />
      <p className="text-sm text-muted">{line}</p>
    </Row>
  );
}

function ListedRow({ file, disabled }: { file: ListedFile; disabled: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Row
      name={file.name}
      tag={file.released === undefined ? null : file.released ? <Tag tone="success">Released</Tag> : <Tag tone="accent">Next release</Tag>}
      action={
        <Button
          variant="subtle-link"
          busy={pending}
          disabled={disabled}
          aria-label={`Remove ${file.name}`}
          onClick={() =>
            start(async () => {
              setError(null);
              try {
                const r = await removeDeliveryFile({ fileId: file.id });
                if (!r.ok) setError(r.error);
              } catch {
                setError("Couldn't reach the server. Try again.");
                router.refresh();
              }
            })
          }
        >
          {pending ? "Removing…" : "Remove"}
        </Button>
      }
    >
      <span className="font-mono text-xs text-subtle">{formatSize(file.size)}</span>
      {error && <ErrorText>{error}</ErrorText>}
    </Row>
  );
}
