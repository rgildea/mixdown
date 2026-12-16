import type { Metadata } from "next";
import { pageTitle } from "@/lib/project-rules";
import { PageHeader } from "@/components/ui";
import { getCurrentWorkspace } from "@/lib/workspace";
import { loadProjects, ProjectsTable } from "../projects-table";
import { UnarchiveButton } from "../[id]/archive-project";

export const metadata: Metadata = { title: pageTitle("Archived projects") };

// Archived projects (#136, approved mockup): hidden from the Projects list, opened or unarchived from here. Engineer-
// side only; the page authorizes itself (the /projects layout's check doesn't protect child pages).
export default async function ArchivedProjectsPage() {
  const workspace = await getCurrentWorkspace();
  const projects = await loadProjects(workspace.id, true);

  return (
    <main className="flex flex-col gap-6">
      <PageHeader
        title="Archived projects"
        back={{ href: "/projects", label: "Projects" }}
        meta="Hidden from your Projects list. Client links, comments and reviews still work."
      />
      {projects.length === 0 ? (
        <p className="text-muted">No archived projects.</p>
      ) : (
        <ProjectsTable
          projects={projects}
          label="Archived projects"
          action={(p) => <UnarchiveButton projectId={p.id} title={p.title} />}
        />
      )}
    </main>
  );
}
