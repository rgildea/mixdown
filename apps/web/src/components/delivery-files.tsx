"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Alert, Button, ErrorText, Tag } from "@/components/ui";
import { claimDeliveryPaid } from "@/app/delivery-actions";
import { DownloadIcon } from "@/components/download-icon";
import { LocalDate } from "@/components/local-date";
import type { ClientFiles } from "@/lib/delivery-rules";
import { formatSize } from "@/lib/delivery-file-rules";
import { filesCount, filesSummary } from "@/lib/delivery-rules";
import { trackNumber } from "@/lib/project-rules";
import { FileIcon } from "@/components/file-icon";
import { FileName } from "@/components/file-name";
import { useDownloadAll, type DownloadAllState } from "@/components/use-download-all";
import { zipProgressLine, zipStoppedLine } from "@/lib/zip-rules";

/**
 * The client's Files card on the review link (#359; since #583, flow review #541 option A): it leads the page once
 * files are released, across the full width above the track heading, because it's the project's, not the open track's.
 * Released: "Your files are ready", each file with its size and its own Download, and, when every file is the approved
 * one, a line pointing to the checksums on the approval record. Ready once paid: the files with a lock, no downloads,
 * and the words say it waits on the studio marking payment, not on a release. Withdrawn: one line. Before release the
 * page doesn't render it. Download all (#384) takes every file as one zip on a computer; a phone takes them one at a time
 * (ADR 0025), so it hides below the sm breakpoint. Extra files (#358) follow the tracks with a file mark instead of a
 * number, named once by their file name. A long file name is cut in the middle and keeps its end, as the player's does
 * (#701 C8).
 * #603 (mockup A, picked by RG 2026-12-09): on an album the tracks are already in the track list, so each track's
 * Download moves there (`FileDownload` in its FILE column) and this card keeps its heading, Download all and the extra
 * files only (`tracksInSheet`); the checksum line goes under the track list. A single has no track list: its file stays
 * here. On a phone, with no Download all, a line links down to the track list (#929).
 * #946: a track's file details are under its file name. An album's rows leave them to the Stats panel.
 * #728: while it waits for payment, a client presses I've paid once; then the card says the studio was told.
 */
export function DeliveryFiles({
  files,
  studio,
  recordHref,
  projectTitle,
  tracksInSheet = false,
  infoOf,
  canClaim,
}: {
  files: Exclude<ClientFiles, { state: "none" }>;
  studio: string | null;
  recordHref: string;
  projectTitle: string;
  /** An album (#603): the tracks' files are in the track list, so the card lists only the extra files. */
  tracksInSheet?: boolean;
  /** Each version's file details on one line, by its id (#946). */
  infoOf: Readonly<Record<string, string | null>>;
  /** A client, who can say they've paid (#728); not a studio member looking at their own link. */
  canClaim: boolean;
}) {
  const all = useDownloadAll(files.state === "withdrawn" ? [] : files.files, projectTitle);
  const running = all.state.kind === "running";
  const { busy, error, download } = useItemDownload(running);
  useEffect(() => setZipRunning(running), [running]);
  const who = studio ?? "The studio";

  if (files.state === "withdrawn") {
    return (
      <section aria-label="Files" className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4" data-testid="delivery-files">
        <h2 className="font-medium">Files</h2>
        <p className="text-sm text-subtle">
          {who} withdrew the files on <LocalDate iso={files.withdrawnAt} format="day" />, so they can&apos;t be downloaded
          any more. Ask the studio if you still need them.
        </p>
      </section>
    );
  }

  const locked = files.state === "locked";
  const listed = tracksInSheet ? files.files.filter((f) => f.extra) : files.files;

  return (
    <section aria-label="Files" className="flex flex-col rounded-card border border-line bg-surface" data-testid="delivery-files">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-heading font-semibold">{locked ? "Your files are ready once paid" : "Your files are ready"}</h2>
              {locked ? (
                <Tag tone="accent">
                  <span className="inline-flex items-center gap-1">
                    <LockIcon />
                    Locked
                  </span>
                </Tag>
              ) : (
                <Tag tone="success">
                  <span>
                    Released <LocalDate iso={files.releasedAt} format="day" />
                  </span>
                </Tag>
              )}
            </div>
            <p className="text-sm text-subtle">
              {locked ? (
                <>
                  {who} released {filesCount(files.files)} on <LocalDate iso={files.releasedAt} format="day" />. Downloads open here
                  as soon as the studio marks your payment as received.
                </>
              ) : (
                [studio, filesSummary(files.files)].filter(Boolean).join(" · ")
              )}
            </p>
          </div>
          {!locked && <DownloadAllButton state={all.state} total={files.totalBytes} onStart={all.start} onCancel={all.cancel} />}
        </div>
        {!locked && <DownloadAllLine state={all.state} tracksInSheet={tracksInSheet} />}
        {!locked && tracksInSheet && (
          <a href="#tracks" className="self-start text-sm text-accent-text underline decoration-accent-line underline-offset-4 hover:decoration-accent-text sm:hidden">
            Download each track from its row below
          </a>
        )}
        {locked && <PaymentClaim deliveryId={files.deliveryId} claimedAt={files.claimedAt} who={who} canClaim={canClaim} />}
      </div>
      <ol>
        {listed.map((f, i) => (
          <li key={f.id} className="flex items-center gap-4 border-t border-line px-4 py-2.5">
            {f.extra ? (
              <>
                <span className="flex w-6 shrink-0 text-subtle">
                  <FileIcon />
                </span>
                <FileName name={f.fileName} className="flex-1 text-sm" />
              </>
            ) : (
              <>
                <span className="w-6 shrink-0 font-mono text-sm text-subtle">{trackNumber(i)}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words">{f.title}</span>
                  <FileName name={f.fileName} className="text-xs text-subtle" />
                  {f.versionId && infoOf[f.versionId] && (
                    <span className="font-mono text-xs text-subtle" data-testid="file-info">
                      {infoOf[f.versionId]}
                    </span>
                  )}
                </span>
              </>
            )}
            <span className="shrink-0 font-mono text-xs text-subtle">{formatSize(f.sizeBytes)}</span>
            {locked ? (
              <span className="flex w-control shrink-0 justify-center text-subtle" aria-label="Locked until paid" role="img">
                <LockIcon />
              </span>
            ) : (
              <Button
                size="sm"
                className="w-control shrink-0 px-0!"
                aria-label={`Download ${f.fileName}`}
                onClick={() => download(f.id)}
                busy={busy !== null}
                disabled={all.state.kind === "running"}
              >
                <DownloadIcon />
              </Button>
            )}
          </li>
        ))}
      </ol>
      {error && (
        <div className="border-t border-line px-4 py-2.5">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {!locked && files.checksumsOnRecord && !tracksInSheet && (
        <p className="border-t border-line px-4 py-2.5 text-xs text-subtle">
          Each approved track is exactly the approved file: checksums are on the{" "}
          <Link href={recordHref} className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground">
            approval record
          </Link>
          .
        </p>
      )}
    </section>
  );
}

/**
 * The client's side of paying (#728, ADR 0025): I've paid tells the studio, and once anyone on the link has, a line says
 * so instead. It unlocks nothing: the studio marks the payment. The line takes focus from the button it replaces.
 */
function PaymentClaim({ deliveryId, claimedAt, who, canClaim }: { deliveryId: string; claimedAt: string | null; who: string; canClaim: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pressed = useRef(false);
  const told = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (claimedAt && pressed.current) told.current?.focus();
  }, [claimedAt]);

  if (claimedAt) {
    return (
      <p ref={told} tabIndex={-1} className="border-l-2 border-accent-line pl-3 text-sm outline-none" data-testid="payment-claimed">
        {who} was told on <LocalDate iso={claimedAt} format="day" /> that you&apos;ve paid. They&apos;ll check it and open the downloads.
      </p>
    );
  }
  if (!canClaim) return null;
  function claim() {
    pressed.current = true;
    start(async () => {
      setError(null);
      try {
        const r = await claimDeliveryPaid({ deliveryId });
        if (!r.ok) setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3 max-sm:flex-col max-sm:items-stretch">
        <Button variant="primary" className="shrink-0" onClick={claim} busy={pending}>
          {pending ? "Telling the studio…" : "I've paid"}
        </Button>
        <p className="text-sm text-subtle">Lets the studio know to check for your payment.</p>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

/**
 * Whether this page's Download all is writing a zip (#603): the track list's row Downloads live outside the Files card,
 * so they read it here (one module, one page) and wait like the card's own rows.
 */
let zipRunning = false;
const zipListeners = new Set<() => void>();
function setZipRunning(running: boolean) {
  zipRunning = running;
  zipListeners.forEach((l) => l());
}
function useZipRunning() {
  return useSyncExternalStore(
    (l) => {
      zipListeners.add(l);
      return () => void zipListeners.delete(l);
    },
    () => zipRunning,
    () => false,
  );
}

/**
 * Asks the download route for one delivered file: the route signs a short-lived URL after checking and logging the
 * download; a refusal (withdrawn or replaced meanwhile, a revoked link) shows as an error instead of a page of JSON.
 * `paused` while Download all runs.
 */
function useItemDownload(paused = false) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function download(id: string) {
    if (busy || paused) return;
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/deliveries/items/${id}/download`, { cache: "no-store" });
      const r = (await res.json()) as { url: string } | { error: string };
      if ("url" in r) window.location.assign(r.url);
      else setError(r.error);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, download };
}

/** A track's released file as the track list shows it (#603): its Download, or a padlock until it's paid. */
export type TrackFile = { itemId: string; fileName: string; locked: boolean };

/** The FILE cell of a track row (#603, mockup A): the same Download as the Files card's rows, with its own error. */
export function FileDownload({ file }: { file: TrackFile }) {
  const zipping = useZipRunning();
  const { busy, error, download } = useItemDownload(zipping);
  if (file.locked) {
    return (
      <span className="flex w-control justify-center text-subtle" aria-label="Locked until paid" role="img">
        <LockIcon />
      </span>
    );
  }
  return (
    <span className="flex flex-col items-start gap-1">
      <Button size="sm" className="w-control px-0!" aria-label={`Download ${file.fileName}`} onClick={() => download(file.itemId)} busy={busy !== null} disabled={zipping}>
        <DownloadIcon />
      </Button>
      {error && <ErrorText>{error}</ErrorText>}
    </span>
  );
}

/** The padlock on a file that unlocks once paid (mockup 359-client-paid). */
function LockIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="7" width="9" height="7" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

/** Download all, Cancel while it runs, Try again after it stopped (mockups 384-*). Computers only: hidden on a phone. */
function DownloadAllButton({ state, total, onStart, onCancel }: { state: DownloadAllState; total: number; onStart: () => void; onCancel: () => void }) {
  if (state.kind === "running") {
    return (
      <Button className="shrink-0 max-sm:hidden" onClick={onCancel}>
        Cancel
      </Button>
    );
  }
  return (
    <Button variant="primary" className="shrink-0 gap-1.5 max-sm:hidden" onClick={onStart}>
      <DownloadIcon />
      {state.kind === "stopped" ? "Try again" : `Download all (${formatSize(total)})`}
    </Button>
  );
}

/** The line under the heading: what Download all does, its progress, that it's saved, or why it stopped. */
function DownloadAllLine({ state, tracksInSheet }: { state: DownloadAllState; tracksInSheet: boolean }) {
  if (state.kind === "running") {
    const pct = state.total > 0 ? Math.min(100, (state.written / state.total) * 100) : 0;
    return (
      <div className="flex flex-col gap-1.5 max-sm:hidden" data-testid="download-all-progress">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <span className="text-sm font-medium">
            Saving <span className="font-mono">{state.zipName}</span>
          </span>
          <span className="font-mono text-xs text-subtle">
            {zipProgressLine(state.entry, state.count, state.written, state.total, formatSize)}
          </span>
        </div>
        <div
          className="h-1 overflow-hidden rounded-full bg-surface-sunken ring-1 ring-line ring-inset"
          role="progressbar"
          aria-label="Download all"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-subtle">Keep this page open until it&apos;s done. The files below wait until it has finished.</p>
      </div>
    );
  }
  if (state.kind === "done") {
    return (
      <p className="text-sm text-subtle max-sm:hidden" role="status">
        <span className="text-success">✓</span> Saved <span className="font-mono">{state.zipName}</span>, {state.count}{" "}
        {state.count === 1 ? "file" : "files"}, {formatSize(state.total)}.
      </p>
    );
  }
  if (state.kind === "stopped") {
    return (
      <div className="max-sm:hidden">
        <Alert tone="danger">{zipStoppedLine(state.entry, state.count, state.fileName, state.why)}</Alert>
      </div>
    );
  }
  return (
    <p className="text-xs text-subtle max-sm:hidden">
      {tracksInSheet
        ? "One zip, saved straight to your computer. Or take each track from its row below."
        : "One zip, saved straight to your computer. Or take the files one at a time below."}
    </p>
  );
}
