import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { LocalDate } from "@/components/local-date";
import { formatBytes } from "@/lib/upload-rules";
import { ButtonLink, PageHeader } from "@/components/ui";
import { currentVersion } from "@/lib/version-rules";
import { DeletedAlert } from "./deleted-alert";

export default async function SongsPage() {
  // Pages check auth themselves; the layout's check doesn't protect them.
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: songs, error } = await supabase
    .from("songs")
    .select("id, title, client_name, created_at, current_version_id, mix_versions!mix_versions_song_id_fkey (id, version_number, original_filename, size_bytes)")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: false });
  if (error) throw error;

  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="Songs" actions={<ButtonLink href="/songs/new" variant="primary">New song</ButtonLink>} />
      <DeletedAlert />

      {songs.length === 0 ? (
        <p className="text-muted">No songs yet. Create one to upload your first mix.</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line" aria-label="Songs">
          {songs.map((song) => {
            // The current version's file (#90); "vN current of M" once there's more than one.
            const current = currentVersion(song.mix_versions, song.current_version_id);
            return (
            <li key={song.id} className="flex items-baseline justify-between gap-4 py-3">
              <div className="min-w-0">
                <Link href={`/songs/${song.id}`} className="block truncate font-medium hover:underline">
                  {song.title}
                </Link>
                {song.client_name && <p className="truncate text-sm text-subtle">{song.client_name}</p>}
                <p className="truncate text-xs text-faint">
                  {current ? (
                    <>
                      {song.mix_versions.length > 1 && (
                        <>
                          <span className="font-mono text-subtle">v{current.version_number} current</span> of{" "}
                          {song.mix_versions.length} ·{" "}
                        </>
                      )}
                      {current.original_filename} · {formatBytes(current.size_bytes)}
                    </>
                  ) : (
                    "No mix yet"
                  )}
                </p>
              </div>
              <span className="shrink-0 text-sm text-subtle">
                <LocalDate iso={song.created_at} />
              </span>
            </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
