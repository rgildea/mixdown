import Link from "next/link";
import { trackHref } from "@/lib/project-rules";
import { allResolved, nameList, openComments, resolvedProgress } from "@/lib/review-rules";

/**
 * Open change requests on a track's current version (#292, studio mockup 4): who asked, and a link to the open
 * comments that say what should change (it selects the track and scrolls to its comments). Once some are resolved, how
 * far the studio has come: "2 of 5 comments resolved" (#773). With all resolved, the next step is a new version; with
 * none at all, the line says so: the request stands until a new version or an approval, so ask the client. On a version someone else
 * approved, "approved wins" (ADR 0020): the line stays but names no next step, since the project's stage line does (#229).
 */
export function ChangeRequests({
  projectId,
  trackId,
  versionNumber,
  requests,
  open,
  resolved,
  approved,
}: {
  projectId: string;
  trackId: string;
  versionNumber: number | null;
  requests: readonly { name: string; recorder?: string | null }[];
  /** Unresolved comments by anyone on the current version, as the server counted them. */
  open: number;
  /** Resolved comments by anyone on the current version (#773). */
  resolved: number;
  /** The current version is approved too, by someone else. */
  approved: boolean;
}) {
  const names = nameList([...new Set(requests.map((r) => r.name))]);
  const recorders = [...new Set(requests.flatMap((r) => (r.recorder ? [r.recorder] : [])))];
  const on = versionNumber !== null ? ` on v${versionNumber}` : "";
  // Selects the track and scrolls to its comments.
  const href = `${trackHref(projectId, trackId)}#comments`;
  return (
    <p aria-label="Change requests" className="text-sm text-muted">
      {open > 0 && resolved === 0 ? (
        <>
          <span className="text-foreground">{names}</span> asked for changes in <CommentsLink href={href}>{openComments(open)}</CommentsLink>
          {on}.
        </>
      ) : open > 0 ? (
        <>
          <span className="text-foreground">{names}</span> asked for changes{on}: <CommentsLink href={href}>{resolvedProgress(open, resolved)}</CommentsLink>.
        </>
      ) : resolved > 0 ? (
        <>
          <span className="text-foreground">{names}</span> asked for changes{on}. {allResolved(resolved)}
          {approved ? "." : ": upload a new version when it’s ready."}
        </>
      ) : (
        <>
          <span className="text-foreground">{names}</span> asked for changes{on}, and no comments are open.
          {!approved && " Ask what should change."}
        </>
      )}
      {recorders.length > 0 && <span className="text-subtle"> Recorded by {nameList(recorders)}.</span>}
    </p>
  );
}

function CommentsLink({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="text-accent-text underline decoration-accent-line underline-offset-4">
      {children}
    </Link>
  );
}
