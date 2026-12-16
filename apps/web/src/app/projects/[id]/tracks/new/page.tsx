import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace, getStudioProjectTitle } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { pageTitle, trackNumber } from "@/lib/project-rules";
import { AddTrackForm } from "./add-track-form";

// "Add track · Night drive · Mixdown" (#686).
export async function generateMetadata({ params }: PageProps<"/projects/[id]/tracks/new">): Promise<Metadata> {
  const { id } = await params;
  const title = await getStudioProjectTitle(id);
  return title ? { title: pageTitle("Add track", title) } : {};
}

export default async function AddTrackPage({ params }: PageProps<"/projects/[id]/tracks/new">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, artist, tracks!tracks_project_fkey (count)")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();
  const next = project.tracks[0]?.count ?? 0;

  return (
    <main className="flex flex-col gap-6">
      {/* The header is the form's: several files make it "Add tracks" (#329). */}
      <AddTrackForm
        projectId={project.id}
        trackCount={next}
        back={project.title}
        meta={
          <>
            {[project.title, project.artist].filter(Boolean).join(" · ")} · goes in as track{" "}
            <span className="font-mono">{trackNumber(next)}</span>
          </>
        }
      />
    </main>
  );
}
