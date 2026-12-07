"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, ErrorText, Tag } from "@/components/ui";
import { DownloadIcon } from "@/components/download-icon";
import { LocalDate } from "@/components/local-date";
import type { ClientFiles } from "@/lib/delivery-rules";
import { formatSize } from "@/lib/delivery-file-rules";
import { filesCount, filesSummary } from "@/lib/delivery-rules";
import { trackNumber } from "@/lib/project-rules";
import { FileIcon } from "@/components/file-icon";

/**
 * The client's Files card on the review link (#359; since #583, flow review #541 option A): it leads the page once
 * files are released, across the full width above the track heading, because it's the project's, not the open track's.
 * Released: "Your files are ready", each file with its size and its own Download, and, when every file is the approved
 * one, a line pointing to the checksums on the approval record. Ready once paid: the files with a lock, no downloads,
 * and the words say it waits on the studio marking payment, not on a release. Withdrawn: one line. Before release the
 * page doesn't render it. Download all (zip, computers only) is #384. Extra files (#358) follow the tracks with a file
 * mark instead of a number, named once by their file name.
 */
export function DeliveryFiles({ files, studio, recordHref }: { files: Exclude<ClientFiles, { state: "none" }>; studio: string | null; recordHref: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  // The route signs a short-lived URL after checking and logging the download; a refusal (withdrawn or replaced
  // meanwhile, a revoked link) shows here instead of opening a page of JSON.
  async function download(id: string) {
    if (busy) return;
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

  return (
    <section aria-label="Files" className="flex flex-col rounded-card border border-line bg-surface" data-testid="delivery-files">
      <div className="flex flex-col gap-1 p-4">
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
              {who} released {filesCount(files.files)} on <LocalDate iso={files.releasedAt} format="day" />. It unlocks here as soon
              as the studio marks your payment as received; you don&apos;t need to do anything else on this page.
            </>
          ) : (
            [studio, filesSummary(files.files)].filter(Boolean).join(" · ")
          )}
        </p>
      </div>
      <ol>
        {files.files.map((f, i) => (
          <li key={f.id} className="flex items-center gap-4 border-t border-line px-4 py-2.5">
            {f.extra ? (
              <>
                <span className="flex w-6 shrink-0 text-subtle">
                  <FileIcon />
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-sm" title={f.fileName}>
                  {f.fileName}
                </span>
              </>
            ) : (
              <>
                <span className="w-6 shrink-0 font-mono text-sm text-subtle">{trackNumber(i)}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words">{f.title}</span>
                  <span className="truncate font-mono text-xs text-subtle" title={f.fileName}>
                    {f.fileName}
                  </span>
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
                disabled={busy !== null}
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
      {!locked && files.checksumsOnRecord && (
        <p className="border-t border-line px-4 py-2.5 text-xs text-subtle">
          Each approved track is exactly the file you approved: checksums are on the{" "}
          <Link href={recordHref} className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground">
            approval record
          </Link>
          .
        </p>
      )}
    </section>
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
