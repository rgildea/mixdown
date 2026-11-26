import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { LocalDate } from "@/components/local-date";
import { TrackMeter } from "@/components/track-meter";
import { DeletedAlert } from "@/components/deleted-alert";
import { ButtonLink, PageHeader } from "@/components/ui";
import { lastUpdated } from "@/lib/project-rules";

// The engineer's home (#199, mockup "Home 1"): one track sheet, a row per project, newest activity first. Tracks
// aren't listed here; every row opens its project page, singles too. #229 adds a Stage column in place of Tracks.
export default async function ProjectsPage() {
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .select("id, title, artist, created_at, songs!songs_project_fkey (id, created_at)")
    .eq("workspace_id", workspace.id);
  if (error) throw error;

  const projects = data
    .map((p) => ({ ...p, updated: lastUpdated(p, p.songs) }))
    .sort((a, b) => b.updated.localeCompare(a.updated));

  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="Projects" actions={<ButtonLink href="/projects/new" variant="primary">New project</ButtonLink>} />
      <DeletedAlert />

      {projects.length === 0 ? (
        <p className="text-muted">No projects yet. Start one to upload your first mix.</p>
      ) : (
        <div className="overflow-hidden rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-left" aria-label="Projects">
            <thead className="bg-surface-sunken font-mono text-xs text-faint">
              <tr className="border-b border-line">
                <th scope="col" className="px-4 py-2 font-normal">PROJECT</th>
                <th scope="col" className="w-20 px-4 py-2 font-normal">TRACKS</th>
                <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">UPDATED</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} className="border-t border-line first:border-t-0">
                  <td className="px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <TrackMeter count={p.songs.length} />
                      <div className="min-w-0">
                        <Link
                          href={`/projects/${p.id}`}
                          className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                        >
                          {p.title}
                        </Link>
                        {p.artist && <p className="truncate text-xs text-subtle">{p.artist}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-sm text-subtle">{p.songs.length || "—"}</td>
                  <td className="px-4 py-2.5 text-sm text-subtle max-sm:hidden">
                    <LocalDate iso={p.updated} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
