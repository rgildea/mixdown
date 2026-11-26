import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { trackNumber } from "@/lib/project-rules";
import { PageHeader } from "@/components/ui";
import { AddTrackForm } from "./add-track-form";

export default async function AddTrackPage({ params }: PageProps<"/projects/[id]/tracks/new">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, artist, songs!songs_project_fkey (count)")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();
  const next = project.songs[0]?.count ?? 0;

  return (
    <main className="flex flex-col gap-6">
      <PageHeader
        title="Add a track"
        back={{ href: `/projects/${project.id}`, label: project.title }}
        meta={
          <>
            {[project.title, project.artist].filter(Boolean).join(" · ")} · goes in as track{" "}
            <span className="font-mono">{trackNumber(next)}</span>
          </>
        }
      />
      <AddTrackForm projectId={project.id} />
    </main>
  );
}
