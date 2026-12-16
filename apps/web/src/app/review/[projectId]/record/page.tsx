import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { getProjectStudioName, getProjectTitle } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { pageTitle, sortTracks, trackCount } from "@/lib/project-rules";
import { getApprovalRecord, getReviewStatus } from "@/lib/reviews";
import { approvedCount, recordTracks, trackStatus } from "@/lib/review-rules";
import { ApprovalRecord } from "@/components/approval-record";
import { ClientPreviewLine, ReviewHeader } from "@/components/review-header";
import { BetaFooter } from "@/components/terms-note";

// "Approval record · Night drive · Northside Studio", or "· Mixdown" while the studio has no name, like the review page
// (#80, #686). Same access as the page.
export async function generateMetadata({ params }: PageProps<"/review/[projectId]/record">): Promise<Metadata> {
  const { projectId } = await params;
  const robots = { index: false };
  if (!(await getSessionUser())) return { robots };
  const title = await getProjectTitle(projectId);
  if (!title) return { robots };
  const studio = await getProjectStudioName(projectId);
  return { title: studio ? `Approval record · ${title} · ${studio}` : pageTitle("Approval record", title), robots };
}

// The client's view of the approval record (#235, mockup A): the same page as the studio's, under the link pages' header (#83),
// reached from "Approval record" under the review sheet. Access comes only from RLS and project_approval_record: a
// studio member, or a guest whose grant's link is still active. Revoked, expired and never-granted all look the same (404).
export default async function ClientRecordPage({ params }: PageProps<"/review/[projectId]/record">) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const user = await getSessionUser();
  if (!user) notFound();
  const supabase = await createClient();
  // Never project_studio_notes: the studio's client name isn't for clients.
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, artist, workspace_id, tracks!tracks_project_fkey (id, title, position, created_at, current_version_id)")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.tracks);
  const [status, rows, studio, membership] = await Promise.all([
    getReviewStatus(project.id),
    getApprovalRecord(project.id),
    getProjectStudioName(project.id),
    // A studio member gets the client-preview line (#83); RLS lets anyone read only their own membership row.
    supabase.from("workspace_members").select("user_id").eq("workspace_id", project.workspace_id).eq("user_id", user.id).maybeSingle(),
  ]);
  if (membership.error) throw membership.error;
  const approved = approvedCount(tracks.map((t) => trackStatus(status.find((r) => r.track_id === t.id))));
  const counts = [trackCount(tracks.length), approved];

  return (
    <div className="mx-auto flex w-full max-w-wide flex-col gap-6 px-4 py-8 sm:px-6 print:p-0">
      <ReviewHeader user={user} />
      {membership.data && <ClientPreviewLine projectId={project.id} />}
      {/* A 960 px reading column inside the 1280 px shell (#471): the record prints, and the header keeps its width. */}
      <main className="mx-auto flex w-full max-w-shell flex-col gap-6">
        <ApprovalRecord
          back={{ href: `/review/${project.id}`, label: "Back to the mixes" }}
          title={project.title}
          meta={[project.title, project.artist, ...counts].filter(Boolean).join(" · ")}
          printMeta={[project.artist, studio, ...counts].filter(Boolean).join(" · ")}
          tracks={recordTracks(
            tracks.map((t) => ({ id: t.id, title: t.title, hasVersion: t.current_version_id !== null })),
            status,
            rows,
          )}
        />
        <div className="print:hidden">
          <BetaFooter />
        </div>
      </main>
    </div>
  );
}
