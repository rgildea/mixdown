import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { DeletedAlert } from "@/components/deleted-alert";
import { ButtonLink, PageHeader } from "@/components/ui";
import { loadProjects, ProjectsTable } from "./projects-table";
import { ProjectsDrop } from "./projects-drop";

// The engineer's home (#199, mockup "Home 1"): one track sheet, a row per active project, newest activity first.
// Tracks aren't listed here; every row opens its project page, singles too. Archived projects (#136) leave the list
// for "Archived (n)" below it. #229 adds a Stage column in place of Tracks. Files dropped on the page start a new
// project (#328); on a project's row, they're added to it as new tracks (#329, ProjectsDrop).
export default async function ProjectsPage() {
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const [projects, archived] = await Promise.all([
    loadProjects(workspace.id, false),
    supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace.id)
      .not("archived_at", "is", null),
  ]);
  if (archived.error) throw archived.error;
  const archivedCount = archived.count ?? 0;

  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="Projects" actions={<ButtonLink href="/projects/new" variant="primary">New project</ButtonLink>} />
      <DeletedAlert />

      <div className="flex flex-col gap-3">
        <ProjectsDrop projects={projects.map((p) => ({ id: p.id, title: p.title }))}>
          {projects.length === 0 ? (
            <p className="text-muted">
              {archivedCount > 0 ? "No active projects. Start one, or open an archived one." : "No projects yet. Start one to upload your first mix."}
            </p>
          ) : (
            <ProjectsTable projects={projects} label="Projects" />
          )}
        </ProjectsDrop>
      </div>
      {archivedCount > 0 && (
        <p>
          <Link
            href="/projects/archived"
            className="text-subtle underline decoration-line-strong underline-offset-4 hover:text-foreground hover:decoration-line-active"
          >
            Archived ({archivedCount})
          </Link>
        </p>
      )}
    </main>
  );
}
