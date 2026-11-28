"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cx } from "@/components/ui";
import { CURRENT_VERSION_EVENT, type CurrentVersionChange } from "@/components/mix-review";
import { useTrackActions, type TrackActionsProps } from "./track-actions";
import { TrackTitle } from "./track-title";

export type StudioSheetTrack = {
  id: string;
  title: string;
  href: string;
  number: string;
  /** "3:41 · 3 versions", or "No mix yet". */
  sub: string;
  playable: boolean;
  /** "v3" (current) or null. */
  version: string | null;
  comments: number;
  /** The review status cell and the change requests (#93), rendered on the server. */
  status: ReactNode;
  requests: ReactNode;
  actions: Omit<TrackActionsProps, "projectId" | "songId" | "title">;
};

// The selected track's glyph: three amber bars where its number would be (as on the client's sheet, #20).
function Playing() {
  return (
    <span aria-hidden="true" className="inline-flex h-3 items-end gap-0.5">
      {[7, 12, 4].map((h, i) => (
        <i key={i} className="block w-[3px] rounded-[1px] bg-primary" style={{ height: h }} />
      ))}
    </span>
  );
}

/**
 * The studio's track sheet on the project page (#246, mockup A), between the player and the comments: every track in
 * order, the selected one highlighted. Another track's title selects it (`?song=<id>`, a page load, as on the client's
 * view), and the pencil beside every title renames it (#137). Each row has Upload vN and a ⋯ menu; on a phone, Upload lives in the menu and the status moves under the title.
 */
export function StudioSheet({ projectId, tracks, selected }: { projectId: string; tracks: StudioSheetTrack[]; selected: number }) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
        <thead className="bg-surface-sunken font-mono text-xs text-faint">
          <tr className="border-b border-line">
            <th scope="col" className="w-14 px-4 py-2 font-normal max-sm:w-11 max-sm:pr-0">TRK</th>
            <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
            <th scope="col" className="w-20 px-4 py-2 font-normal max-sm:hidden">VERSION</th>
            <th scope="col" className="w-[230px] px-4 py-2 font-normal max-sm:hidden">STATUS</th>
            <th scope="col" className="w-20 px-4 py-2 font-normal max-sm:hidden">CMTS</th>
            <th scope="col" className="w-[148px] py-2 pr-3 font-normal max-sm:w-12">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((t, i) => (
            <TrackRow key={t.id} projectId={projectId} track={t} selected={i === selected} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrackRow({ projectId, track: t, selected }: { projectId: string; track: StudioSheetTrack; selected: boolean }) {
  const { uploadButton, menu, status, hidden } = useTrackActions({ projectId, songId: t.id, title: t.title, ...t.actions });
  const version = useCurrentVersion(t.id, t.version);
  return (
    <>
      <tr
        aria-label={t.title}
        aria-current={selected ? "true" : undefined}
        className={cx(
          "border-t border-line align-middle first:border-t-0",
          selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]",
        )}
      >
        <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:pr-0">
          {selected ? (
            <>
              <Playing />
              <span className="sr-only">{t.number}, selected</span>
            </>
          ) : (
            t.number
          )}
        </td>
        <td className="min-w-0 px-4 py-2.5">
          {/* The name and its rename pencil (#137); another track's name still selects it. */}
          <TrackTitle
            songId={t.id}
            title={t.title}
            href={selected ? undefined : t.href}
            className={cx(
              selected
                ? cx("font-medium", !t.playable && "text-faint")
                : cx(
                    "underline underline-offset-4 hover:decoration-line-active",
                    t.playable ? "font-medium decoration-line-strong" : "text-faint decoration-line",
                  ),
            )}
            below={
              <p className={cx("truncate text-xs", t.playable ? "text-subtle" : "text-faint")}>
                <span className="sm:hidden">{t.version && `${t.version} · `}</span>
                {t.sub}
              </p>
            }
          />
          {t.status && <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">{t.status}</div>}
          {status && <div className="mt-2">{status}</div>}
        </td>
        <td className={cx("px-4 py-2.5 font-mono text-sm max-sm:hidden", version ? "text-subtle" : "text-faint")}>
          {version ?? "—"}
        </td>
        <td className="px-4 py-2.5 max-sm:hidden" data-testid="track-status">
          <span className="flex flex-wrap items-center gap-1.5">{t.status}</span>
        </td>
        <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{t.playable ? t.comments : ""}</td>
        <td className="py-2.5 pr-3">
          <div className="flex items-center justify-end gap-1">
            <span className="max-sm:hidden">{uploadButton}</span>
            {menu}
          </div>
          {hidden}
        </td>
      </tr>
      {t.requests && (
        // What the client asked to change on this version (#93 option A): a to-do list per track.
        <tr aria-label={`Change requests on ${t.title}`} className={cx(selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}>
          <td className="max-sm:hidden" />
          <td colSpan={5} className="px-4 pb-3">
            {t.requests}
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * The track's current version label: the server's, until Make current (#90) changes it in the player, which doesn't
 * re-render the page. Fresh server data (a different `server` label) wins again.
 */
function useCurrentVersion(songId: string, server: string | null) {
  const [made, setMade] = useState<{ over: string | null; label: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CurrentVersionChange>).detail;
      if (d.songId === songId) setMade({ over: server, label: `v${d.versionNumber}` });
    };
    window.addEventListener(CURRENT_VERSION_EVENT, on);
    return () => window.removeEventListener(CURRENT_VERSION_EVENT, on);
  }, [songId, server]);
  return made && made.over === server ? made.label : server;
}
