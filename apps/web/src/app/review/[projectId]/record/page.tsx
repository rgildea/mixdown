import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { getProjectStudioName } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { sortTracks, trackCount } from "@/lib/project-rules";
import { getApprovalRecord, getReviewStatus } from "@/lib/reviews";
import { approvedCount, recordTracks, trackStatus } from "@/lib/review-rules";
import { ApprovalRecord } from "@/components/approval-record";
import { Wordmark } from "@/components/ui";
import { BetaFooter } from "@/components/terms-note";

export const metadata: Metadata = { title: "Approval record", robots: { index: false } };

// The client's view of the approval record (#235, mockup A): the same page as the studio's, without the studio header,
// reached from "Approval record" under the review sheet. Access comes only from RLS and project_approval_record: a
// studio member, or a guest whose grant's link is still active. Revoked, expired and never-granted all look the same (404).
export default async function ClientRecordPage({ params }: PageProps<"/review/[projectId]/record">) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  if (!(await getSessionUser())) notFound();
  const supabase = await createClient();
  // Never project_studio_notes: the studio's client name isn't for clients.
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, artist, songs!songs_project_fkey (id, title, position, created_at, current_version_id)")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.songs);
  const [status, rows, studio] = await Promise.all([getReviewStatus(project.id), getApprovalRecord(project.id), getProjectStudioName(project.id)]);
  const approved = approvedCount(tracks.map((t) => trackStatus(status.find((r) => r.song_id === t.id))));
  const counts = [trackCount(tracks.length), approved];

  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-6 px-4 py-10 sm:px-6 print:p-0">
      <div className="print:hidden">
        <Wordmark />
      </div>
      <ApprovalRecord
        back={{ href: `/review/${project.id}`, label: "Back to the mixes" }}
        title={project.title}
        meta={[project.title, project.artist, ...counts].filter(Boolean).join(" · ")}
        printMeta={[project.artist, studio, ...counts].filter(Boolean).join(" · ")}
        tracks={recordTracks(
          tracks.map((t) => ({ id: t.id, title: t.title, hasMix: t.current_version_id !== null })),
          status,
          rows,
        )}
      />
      <div className="print:hidden">
        <BetaFooter />
      </div>
    </main>
  );
}
