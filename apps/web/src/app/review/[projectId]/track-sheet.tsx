import Link from "next/link";
import { cx } from "@/components/ui";
import { formatDuration } from "@/lib/waveform-rules";
import { trackNumber } from "@/lib/project-rules";

export type SheetTrack = { id: string; title: string; durationMs: number | null; comments: number; playable: boolean };

// The playing track's glyph: three amber bars where its number would be.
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
 * The client's track sheet (#20, mockup A2): every track of the project in order, the open one highlighted. Any other
 * track with a mix opens it (`?song=<id>`, a page load); a track with no mix yet is listed but not a link. #93 adds a
 * verdict column here.
 */
export function TrackSheet({ projectId, tracks, open }: { projectId: string; tracks: SheetTrack[]; open: number }) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
        <thead className="bg-surface-sunken font-mono text-xs text-faint">
          <tr className="border-b border-line">
            <th scope="col" className="w-14 px-4 py-2 font-normal">TRK</th>
            <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
            <th scope="col" className="w-24 px-4 py-2 font-normal">LENGTH</th>
            <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">COMMENTS</th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((t, i) => {
            const isOpen = i === open;
            return (
              <tr
                key={t.id}
                aria-current={isOpen ? "true" : undefined}
                className={cx(
                  "border-t border-line align-middle first:border-t-0",
                  isOpen && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]",
                )}
              >
                <td className="px-4 py-2.5 font-mono text-sm text-subtle">
                  {isOpen ? (
                    <>
                      <Playing />
                      <span className="sr-only">{trackNumber(i)}, playing</span>
                    </>
                  ) : (
                    trackNumber(i)
                  )}
                </td>
                <td className="min-w-0 px-4 py-2.5">
                  {isOpen ? (
                    <span className="block truncate font-medium">{t.title}</span>
                  ) : t.playable ? (
                    <Link
                      href={`/review/${projectId}?song=${t.id}`}
                      className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                    >
                      {t.title}
                    </Link>
                  ) : (
                    <>
                      <span className="block truncate text-faint">{t.title}</span>
                      <span className="block text-xs text-faint">No mix yet</span>
                    </>
                  )}
                </td>
                <td className={cx("px-4 py-2.5 font-mono text-sm", t.durationMs === null ? "text-faint" : "text-subtle")}>
                  {t.durationMs === null ? "—" : formatDuration(t.durationMs)}
                </td>
                <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{t.playable ? t.comments : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
