import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace, getProjectStudioName, getStudioProjectTitle } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { pageTitle, sortTracks, trackCount } from "@/lib/project-rules";
import { getApprovalRecord, getReviewStatus } from "@/lib/reviews";
import { approvedCount, recordTracks, trackStatus } from "@/lib/review-rules";
import { ApprovalRecord } from "@/components/approval-record";

// "Approval record · Night drive · Mixdown" (#686).
export async function generateMetadata({ params }: PageProps<"/projects/[id]/record">): Promise<Metadata> {
  const { id } = await params;
  const title = await getStudioProjectTitle(id);
  return title ? { title: pageTitle("Approval record", title) } : {};
}

// The studio's approval record of a project (#235, mockup A): reached from "Approval record" under the project title.
// Studio members only, scoped to the user's own workspace like the project page (a guest of the project reads it at
// /review/{project}/record); a foreign project is simply not found. The rows come from project_approval_record.
export default async function StudioRecordPage({ params }: PageProps<"/projects/[id]/record">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, artist, tracks!tracks_project_fkey (id, title, position, created_at, current_version_id)")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.tracks);
  const [status, rows, studio] = await Promise.all([getReviewStatus(project.id), getApprovalRecord(project.id), getProjectStudioName(project.id)]);
  const approved = approvedCount(tracks.map((t) => trackStatus(status.find((r) => r.track_id === t.id))));
  const counts = [trackCount(tracks.length), approved];

  // The one-column layout (#702): a 960 px column from the wordmark's left edge, inside the 1280 px shell.
  return (
    <main className="flex w-full max-w-shell flex-col gap-6">
      <ApprovalRecord
        studio
        back={{ href: `/projects/${project.id}`, label: project.title }}
        title={project.title}
        meta={[project.title, project.artist, ...counts].filter(Boolean).join(" · ")}
        printMeta={[project.artist, studio, ...counts].filter(Boolean).join(" · ")}
        tracks={recordTracks(
          tracks.map((t) => ({ id: t.id, title: t.title, hasVersion: t.current_version_id !== null })),
          status,
          rows,
        )}
      />
    </main>
  );
}
