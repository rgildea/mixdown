"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { barClass } from "@/components/version-upload";
import { Popover, cx } from "@/components/ui";
import { UploadIcon } from "@/components/upload-icon";
import { MAX_UPLOADS_AT_ONCE } from "@/lib/track-file-rules";
import { indicator, panelLine, pendingCount, rowUploadLabel, runFraction, runProgress } from "@/lib/upload-progress-rules";
import { useProjectUploads } from "./track-uploads";

// Upload progress away from the project page (#365, mockup A, docs/specs/365-uploads-elsewhere/): the Projects row's bar,
// and the header indicator with its panel on another project's page. The queue is TrackUploads (the /projects layout).

/** How long "Uploaded" stays in the header once the last upload elsewhere finished. */
const DONE_MS = 4000;

/**
 * A Projects row's STATUS cell (365-a-projects): while the project uploads, a thin bar and "Uploading 2 of 5 tracks ·
 * 38%" (overall, by bytes) in place of `children` (its status), which come back when the last file finishes.
 */
export function RowUploadStatus({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const uploads = useProjectUploads();
  const p = runProgress(uploads?.run(id) ?? []);
  const label = rowUploadLabel(p);
  if (!label) return <>{children}</>;
  return (
    <div data-testid="row-uploads" className="flex flex-col gap-1">
      <progress aria-label={`Upload progress of ${title}`} value={runFraction(p)} max={1} className={barClass} />
      <p className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted">
        <UploadIcon size={12} />
        {label}
      </p>
    </div>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-success">
      <path d="M2.5 7.5l3 3 6-7" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="shrink-0 text-danger">
      <path d="M8 1.8l6.6 12H1.4z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 6.2v3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="11.8" r=".85" fill="currentColor" />
    </svg>
  );
}

/** Runs `run` when the panel closes (it unmounts with it): finished projects' lines go then (365-a-panel). */
function OnClose({ run }: { run: () => void }) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => () => latest.current(), []);
  return null;
}

/**
 * The header's upload indicator (365-a-elsewhere, -panel, -failed, -phone): shown only while files of a project other
 * than the one on screen are uploading ("Uploading 5 tracks" and a mini bar), red while one of them failed and its
 * project hasn't been opened since, and "Uploaded" for a few seconds once they're all done. On the Projects page the rows
 * show progress, so it shows only a failure there (and progress on a phone, where the rows' STATUS column is hidden).
 * It opens a panel: a line per project with Open, and a footer on what still ends uploads. No Cancel: that stays on the
 * project's page (#344).
 */
export function UploadsIndicator() {
  const uploads = useProjectUploads();
  const pathname = usePathname();
  const { id: onScreen } = useParams<{ id?: string }>();
  const others = (uploads?.projects() ?? []).filter((p) => p.id !== onScreen);
  const pending = others.reduce((n, p) => n + pendingCount(runProgress(p.files)), 0);
  const failed = others.some((p) => p.files.some((f) => f.state === "failed"));

  // "Uploaded" once the last pending file elsewhere finishes, not when the engineer opens the project that was uploading
  // (set while rendering, as React suggests for state that follows other state).
  const [prev, setPrev] = useState({ pending, onScreen });
  // Each finish elsewhere counts once (0: none showing), so a later one restarts the few seconds.
  const [done, setDone] = useState(0);
  if (prev.pending !== pending || prev.onScreen !== onScreen) {
    setPrev({ pending, onScreen });
    if (pending > 0) setDone(0);
    else if (prev.pending > 0 && prev.onScreen === onScreen && !failed) setDone((n) => n + 1);
  }
  useEffect(() => {
    if (done === 0) return;
    const t = setTimeout(() => setDone(0), DONE_MS);
    return () => clearTimeout(t);
  }, [done]);

  const ind = indicator(
    others.map((p) => p.files),
    { justDone: done > 0 },
  );
  const onProjects = pathname === "/projects";
  if (!uploads || !ind || (onProjects && ind.tone === "done")) return null;
  const phoneOnly = onProjects && ind.tone === "progress";

  return (
    <div data-testid="uploads-indicator" className={cx("ml-auto", phoneOnly && "sm:hidden")}>
      {/* Remounted on each page, so Open (a link) closes it. */}
      <Popover
        key={pathname}
        label="Uploads in other projects"
        aria-label={ind.label}
        triggerClassName={cx(
          "inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-control border bg-surface px-2.5 text-sm hover:border-line-active",
          ind.tone === "failed" ? "border-danger-line text-danger" : "border-line-strong text-foreground",
        )}
        panelClassName="w-80 max-sm:w-[calc(100vw-2rem)]"
        trigger={
          <>
            <span className="inline-flex shrink-0">{ind.tone === "done" ? <CheckIcon /> : <UploadIcon size={14} />}</span>
            <span className="max-sm:hidden">{ind.label}</span>
            <span className="sm:hidden">{ind.short}</span>
            {ind.fraction !== null && (
              <progress aria-hidden="true" value={ind.fraction} max={1} className={cx(barClass.replace("w-full", ""), "w-12 shrink-0 sm:w-20")} />
            )}
            <span aria-hidden="true" className="text-xs text-subtle">
              ▾
            </span>
          </>
        }
      >
        <OnClose run={uploads.seeRuns} />
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <span>Uploading in other projects</span>
          <span className="font-mono text-xs text-subtle">
            {uploads.running} of {MAX_UPLOADS_AT_ONCE} at once
          </span>
        </div>
        <ul>
          {others.map((p) => {
            const line = panelLine(p.files);
            const progress = runProgress(p.files);
            return (
              <li key={p.id} aria-label={p.title} className="flex flex-col gap-2 border-b border-line px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate font-medium text-foreground">{p.title}</span>
                  <Link
                    href={`/projects/${p.id}`}
                    className="shrink-0 underline decoration-line-strong underline-offset-4 hover:text-foreground hover:decoration-line-active"
                  >
                    Open
                  </Link>
                </div>
                {line.tone === "progress" && (
                  <progress aria-label={`Upload progress of ${p.title}`} value={runFraction(progress)} max={1} className={barClass} />
                )}
                <p className={cx("flex items-center gap-1.5 text-xs", line.tone === "failed" ? "text-danger" : "text-subtle")}>
                  {line.tone === "done" && <CheckIcon />}
                  {line.tone === "failed" && <WarnIcon />}
                  {line.text}
                </p>
              </li>
            );
          })}
        </ul>
        <p className="px-4 py-3 text-xs text-subtle">
          Leaving Projects (Profile, Sign out) or closing the tab stops these uploads.
        </p>
      </Popover>
    </div>
  );
}
