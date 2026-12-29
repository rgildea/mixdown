import type { ReactNode } from "react";
import { FileIcon } from "@/components/file-icon";
import { LocalDate } from "@/components/local-date";
import { formatSize } from "@/lib/delivery-file-rules";
import {
  deliveryEnd,
  downloadsByFile,
  downloadsSummary,
  downloadsWord,
  deliveredDetail,
  logEntries,
  takenNote,
  zipEntryWords,
  type LogDelivery,
  type LogEntry,
  type LoggedDownload,
} from "@/lib/delivery-log-rules";
import { trackNumber } from "@/lib/project-rules";
import { FileHashes } from "@/components/file-hashes";

// The studio's delivery log (#360, mockup A approved by RG 2026-12-08; docs/specs/360-delivery-log/). Server-rendered: the
// disclosures are native <details>, so no client code. The rows are the client's downloads only (the page filters out
// the studio's own).

/** A delivered item as the log shows it. */
export type LogFile = { id: string; position: number; kind: string; track_title: string | null; file_name: string };

/** A file of the active delivery (#601): the record's facts too, as the one list shows them. */
export type DeliveredFile = LogFile & {
  size_bytes: number;
  sha256: string | null;
  version_number: number | null;
  approved_version_number: number | null;
  /** A track's file details on one line (#946); null for an extra file. */
  info: string | null;
};

const NOTE = "A download means Mixdown handed out a link to the file; it can't tell whether the download finished.";
const GUESTS = "Guest names are typed by the client and not verified.";
/** How many single downloads Every download shows before Show more. */
const FIRST = 20;

function Chevron() {
  return (
    <svg
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="text-subtle transition-transform group-open:rotate-90"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

function Disclosure({ label, children, testId }: { label: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <details className="group" data-testid={testId}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        {label}
        <Chevron />
      </summary>
      {children}
    </details>
  );
}

function Who({ names }: { names: string[] }) {
  return names.map((n, i) => (
    <span key={i}>
      {i > 0 && ", "}
      <span className="font-medium text-foreground">{n}</span>
      <span className="ml-1 text-xs text-subtle">guest</span>
    </span>
  ));
}

/**
 * The file's name cell: a track's title over its file name, or an extra file's name with the file mark. A file of the
 * active delivery (#601, `record`) shows the record's facts on the mono line instead: what it stands for, or its size;
 * a track's file details go under it (#946).
 */
function FileName({ file, number, record }: { file: LogFile; number: string | null; record: DeliveredFile | null }) {
  return (
    <>
      <span className="w-6 shrink-0 font-mono text-sm text-subtle">{number ?? <FileIcon />}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {file.kind === "version" ? (
          <>
            <span className="text-sm font-medium">{file.track_title}</span>
            <span className="truncate font-mono text-xs text-subtle max-sm:whitespace-normal">
              {record ? deliveredDetail(record) : file.file_name}
            </span>
            {record?.info && (
              <span className="font-mono text-xs text-subtle" data-testid="file-info">
                {record.info}
              </span>
            )}
          </>
        ) : (
          <>
            <span className="truncate font-mono text-sm" title={file.file_name}>
              {file.file_name}
            </span>
            {record && <span className="font-mono text-xs text-subtle">{deliveredDetail(record)}</span>}
          </>
        )}
      </span>
    </>
  );
}

/**
 * One line per delivered file (who took it and when, or Not downloaded yet). With `record` (the active delivery, #601),
 * each line also carries the record's facts; the hashes are behind Details under the list (#700). The page says which list it is, not the shape of the rows.
 */
function ByFile(
  props: { files: readonly DeliveredFile[]; rows: readonly LoggedDownload[]; record: true } | { files: readonly LogFile[]; rows: readonly LoggedDownload[]; record?: false },
) {
  const { rows } = props;
  const sorted = [...props.files].sort((a, b) => a.position - b.position);
  const lines = new Map(downloadsByFile(sorted, rows).map((l) => [l.itemId, l]));
  let track = 0;
  return (
    <ol aria-label="Downloads by file" className="flex flex-col">
      {sorted.map((f) => {
        const l = lines.get(f.id)!;
        const times = takenNote(l);
        const record = props.record ? (f as DeliveredFile) : null;
        return (
          <li
            key={f.id}
            data-testid="download-file"
            data-kind={f.kind}
            className="flex items-baseline gap-x-4 gap-y-1 border-t border-line py-2.5 max-sm:flex-wrap"
          >
            <FileName file={f} number={f.kind === "version" ? trackNumber(track++) : null} record={record} />
            <span className="shrink-0 text-right text-sm text-muted max-sm:basis-full max-sm:pl-10 max-sm:text-left">
              {l.latest ? (
                <>
                  <Who names={l.names} /> · <LocalDate iso={l.latest} format="dayTime" />
                  {times && ` · ${times}`}
                </>
              ) : (
                <span className="text-subtle">Not downloaded yet</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Every download, newest first: a line per single download, one per Download all zip (#384, mockup 384-log-A-open). */
function OneByOne({ files, rows }: { files: readonly LogFile[]; rows: readonly LoggedDownload[] }) {
  const name = new Map(files.map((f) => [f.id, f.file_name]));
  const all = logEntries(rows, files);
  const line = (e: LogEntry, i: number) => (
    <li key={i} data-testid="download-row" className="flex items-baseline gap-4 border-t border-line py-2 text-sm max-sm:flex-wrap max-sm:gap-x-3">
      <span className="w-28 shrink-0 font-mono text-xs text-subtle">
        <LocalDate iso={e.at} format="dayTime" />
      </span>
      {e.kind === "file" ? (
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{name.get(e.itemId)}</span>
      ) : (
        <span className="min-w-0 flex-1 truncate" data-testid="zip-row">
          {zipEntryWords(e)}
          {e.itemIds.length < e.of && (
            <span className="text-xs text-subtle">
              {" "}
              · got links for {e.itemIds.map((id) => name.get(id)).join(", ")}, then stopped or was cancelled
            </span>
          )}
        </span>
      )}
      <span className="shrink-0 text-muted">
        <Who names={[e.name]} />
      </span>
    </li>
  );
  return (
    <div className="mt-1 flex flex-col">
      <ol aria-label="Every download" className="flex flex-col">
        {all.slice(0, FIRST).map(line)}
      </ol>
      {all.length > FIRST && (
        <Disclosure label={`Show ${all.length - FIRST} more`}>
          <ol className="flex flex-col">{all.slice(FIRST).map((e, i) => line(e, i + FIRST))}</ol>
        </Disclosure>
      )}
      {all.some((e) => e.kind === "zip" && e.itemIds.length < e.of) && (
        <p className="mt-2 text-xs text-subtle">A zip that got links for only some files stopped or was cancelled before the rest.</p>
      )}
    </div>
  );
}

/**
 * The active delivery's files, once (#601, mockup C picked by RG 2026-12-09): each file with the record's facts and who
 * took it (#360), the summary, and Every download once there is one. The page puts the notes and actions under it.
 */
export function DeliveredFiles({ files, rows }: { files: readonly DeliveredFile[]; rows: readonly LoggedDownload[] }) {
  const summary = downloadsSummary(downloadsByFile(files, rows), rows);
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">
        Files{" "}
        <span className="ml-1.5 text-xs font-normal text-subtle" data-testid="downloads">
          {summary}
        </span>
      </h3>
      <ByFile files={files} rows={rows} record />
      <FileHashes files={[...files].sort((a, b) => a.position - b.position).map((f) => ({ name: f.file_name, sha256: f.sha256 }))} />
      {rows.length > 0 && (
        <Disclosure label="Every download" testId="every-download">
          <OneByOne files={files} rows={rows} />
        </Disclosure>
      )}
    </div>
  );
}

/** What the page says under the files about downloads: only once there is one. */
export function downloadsNote(rows: readonly LoggedDownload[]): string | null {
  return rows.length > 0 ? `${NOTE} ${GUESTS}` : null;
}

/** An earlier delivery as the list needs it. */
export type EarlierDelivery = LogDelivery & {
  payment: string;
  released_by: string;
  paid_at: string | null;
  paid_marked_by: string | null;
  withdrawn_by: string | null;
  files: LogFile[];
  sizeBytes: number;
};

/**
 * Earlier deliveries (#360): every delivery of the project but the active one, newest first, with what ended it and its
 * downloads by file behind the count. `who` names a member ("you" / "another member").
 */
export function EarlierDeliveries({
  deliveries,
  all,
  rows,
  who,
}: {
  deliveries: readonly EarlierDelivery[];
  all: readonly LogDelivery[];
  rows: readonly LoggedDownload[];
  who: (userId: string | null) => string;
}) {
  if (deliveries.length === 0) return null;
  return (
    <section aria-label="Earlier deliveries" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 max-sm:p-4">
      <h2 className="text-heading font-semibold">Earlier deliveries</h2>
      <ol className="-mx-5 flex flex-col max-sm:-mx-4">
        {deliveries.map((d) => {
          const mine = rows.filter((r) => r.delivery_id === d.id);
          const tracks = d.files.filter((f) => f.kind === "version").length;
          const extras = d.files.length - tracks;
          const end = deliveryEnd(d, all);
          const after = [
            d.paid_at && (
              <span key="paid">
                Marked paid <LocalDate iso={d.paid_at} format="dayTime" /> by {who(d.paid_marked_by)}
              </span>
            ),
            end?.kind === "withdrawn" && (
              <span key="end">
                Withdrawn <LocalDate iso={end.at} format="dayTime" /> by {who(d.withdrawn_by)}
              </span>
            ),
            end?.kind === "replaced" && (
              <span key="end">Replaced by Release again{end.at && <> on <LocalDate iso={end.at} format="dayTime" /></>}</span>
            ),
          ].filter(Boolean);
          return (
            <li key={d.id} data-testid="earlier-delivery" className="flex flex-col gap-1 border-t border-line px-5 py-3 max-sm:px-4">
              <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="w-28 shrink-0 font-mono text-xs text-subtle">
                  <LocalDate iso={d.released_at} format="dayTime" />
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">Released by {who(d.released_by)}</span>
                  <span className="text-xs text-subtle">
                    {" "}
                    · {d.payment === "free" ? "Free download" : "Require payment"} · {tracks} {tracks === 1 ? "track" : "tracks"}
                    {extras > 0 && ` and ${extras} extra ${extras === 1 ? "file" : "files"}`}, {formatSize(d.sizeBytes)}
                  </span>
                </span>
              </p>
              {after.length > 0 && (
                <p className="text-xs text-subtle sm:pl-32">
                  {after.map((a, i) => (
                    <span key={i}>
                      {i > 0 && " · "}
                      {a}
                    </span>
                  ))}
                </p>
              )}
              <div className="sm:pl-32">
                {mine.length === 0 ? (
                  <p className="text-sm text-subtle">No downloads</p>
                ) : (
                  <Disclosure label={downloadsWord(mine)}>
                    <ByFile files={d.files} rows={mine} />
                  </Disclosure>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-subtle">
        {NOTE} {GUESTS} Your studio&apos;s own downloads aren&apos;t listed.
      </p>
    </section>
  );
}
