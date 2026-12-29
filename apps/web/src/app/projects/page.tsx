import type { Metadata } from "next";
import { pageTitle } from "@/lib/project-rules";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { studioUsage } from "@/lib/storage";
import { StorageWarning } from "@/components/storage-usage";
import { DeletedAlert } from "@/components/deleted-alert";
import { PageHeader } from "@/components/ui";
import { loadProjects, ProjectsTable } from "./projects-table";
import { ProjectsDrop } from "./projects-drop";
import { ProjectRowDialogs, ProjectRowMenu } from "./project-row-menu";
import { isUuid } from "@/lib/comment-rules";
import { getDeleteDetails, getShareDetails } from "@/lib/project-dialogs";
import { NewProjectButton, NewProjectProvider } from "./new-project";

export const metadata: Metadata = { title: pageTitle("Projects") };

// The engineer's home (#199, mockup "Home 1"): one track sheet, a row per active project, grouped by whose turn it is (#229), newest activity first.
// Tracks aren't listed here; every row opens its project page, singles too. Archived projects (#136) leave the list
// for "Archived (n)" below it. New project is a dialog here (#534), and
// files dropped on the page open it with them (#328); on a project's row, they're added to it as new tracks (#329, ProjectsDrop). From 90% of the studio's
// storage used, a note under the heading says how much is left (#573). `?new` (a first sign-in, from /welcome) opens New project (#833).
// Each row's ⋯ menu (#615) opens the project page's dialogs here. `?share=<id>` and `?delete=<id>` load what those two
// show for that one project, so no other row pays for it, and every save re-renders the open dialog (ADR 0022).
const isId = (v: string | string[] | undefined): v is string => typeof v === "string" && isUuid(v);

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const { new: openNew, share, delete: remove } = await searchParams;
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const [projects, archived, usage, shareDialog, deleteDialog] = await Promise.all([
    loadProjects(workspace.id, false),
    supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspace.id)
      .not("archived_at", "is", null),
    studioUsage(workspace.id),
    isId(share) ? getShareDetails(workspace.id, share) : null,
    isId(remove) ? getDeleteDetails(workspace.id, remove) : null,
  ]);
  if (archived.error) throw archived.error;
  const archivedCount = archived.count ?? 0;

  return (
    <main className="flex flex-col gap-6">
      <NewProjectProvider openOnLoad={openNew !== undefined}>
      <PageHeader title="Projects" actions={<NewProjectButton />} />
      {usage && <StorageWarning usage={usage} />}
      {/* Keyed by the count: a delete from a row's ⋯ menu stays on this page, and the alert reads on mount. */}
      <DeletedAlert key={projects.length} />

      <ProjectRowDialogs ids={projects.map((p) => p.id)} share={shareDialog} remove={deleteDialog}>
        <ProjectsDrop projects={projects.map((p) => ({ id: p.id, title: p.title }))}>
          {projects.length === 0 ? (
            <p className="text-muted">
              {archivedCount > 0 ? "No active projects. Start one, or open an archived one." : "No projects yet. Start one to upload your first mix."}
            </p>
          ) : (
            <ProjectsTable
              projects={projects}
              label="Projects"
              grouped
              action={(p) => (
                <ProjectRowMenu
                  project={{ id: p.id, title: p.title, artist: p.artist, clientName: p.clientName }}
                  // Nothing to share in an empty project (#534), unless a link is out already: as on its page.
                  canShare={p.tracks > 0 || p.linked}
                  reviewed={p.reviewed}
                />
              )}
            />
          )}
        </ProjectsDrop>
      </ProjectRowDialogs>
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
      </NewProjectProvider>
    </main>
  );
}
