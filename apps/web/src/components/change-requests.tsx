import Link from "next/link";
import { trackHref } from "@/lib/project-rules";
import { nameList, openComments } from "@/lib/review-rules";

/**
 * Open change requests on a track's current version (#292, studio mockup 4): who asked, and a link to the open
 * comments that say what should change (it selects the track and scrolls to its comments). With none open, the line
 * says so: the request stands until a new version or an approval, so ask the client.
 */
export function ChangeRequests({
  projectId,
  trackId,
  versionNumber,
  requests,
  open,
}: {
  projectId: string;
  trackId: string;
  versionNumber: number | null;
  requests: readonly { name: string; recorder?: string | null }[];
  /** Unresolved comments by anyone on the current version, as the server counted them. */
  open: number;
}) {
  const names = nameList([...new Set(requests.map((r) => r.name))]);
  const recorders = [...new Set(requests.flatMap((r) => (r.recorder ? [r.recorder] : [])))];
  const on = versionNumber !== null ? ` on v${versionNumber}` : "";
  return (
    <p aria-label="Change requests" className="text-sm text-muted">
      {open > 0 ? (
        <>
          <span className="text-foreground">{names}</span> asked for changes in{" "}
          <Link
            href={`${trackHref(projectId, trackId)}#comments`}
            className="text-accent-text underline decoration-accent-line underline-offset-4"
          >
            {openComments(open)}
          </Link>
          {on}.
        </>
      ) : (
        <>
          <span className="text-foreground">{names}</span> asked for changes{on}, and no comments are open. Ask what should
          change.
        </>
      )}
      {recorders.length > 0 && <span className="text-subtle"> Recorded by {nameList(recorders)}.</span>}
    </p>
  );
}
