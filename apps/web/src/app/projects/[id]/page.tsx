import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { formatDuration } from "@/lib/waveform-rules";
import { currentVersion, pickVersion } from "@/lib/version-rules";
import { isUuid } from "@/lib/comment-rules";
import { pickStudioTrack, sortTracks, trackCount, trackHref } from "@/lib/project-rules";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback } from "@/lib/r2";
import { MixCard } from "@/components/mix-card";
import { getCommenter, getSongComments } from "@/lib/comments";
import { StudioSheet } from "./studio-sheet";
import { TrackTitle } from "./track-title";
import { ManageVersionsDialog } from "./manage-versions";
import { TrackActionsBar, type TrackActionsProps } from "./track-actions";
import { DeletedAlert } from "@/components/deleted-alert";
import { StudioOnly } from "@/components/studio-only";
import { ButtonLink } from "@/components/ui";
import { EditDetails } from "./edit-details";
import { DeleteProject } from "./delete-project";
import { ArchiveProject, ArchivedBanner } from "./archive-project";
import { SharePanel } from "./share-panel";
import { siteUrl } from "@/lib/site-url";
import { getReviewStatus } from "@/lib/reviews";
import { approvedCount, arrivedPhrase, nameList, startAt, trackStatus } from "@/lib/review-rules";
import { RecordReview } from "./record-review";
import { TrackPlace } from "./track-order";
import { ChangeRequests, StatusCell } from "@/components/review-status";
import { LocalDate } from "@/components/local-date";

// A project and its tracks (#199), reworked around one player (#246, mockup A): the selected track's player, the track
// sheet beneath it (Upload vN and ⋯ on every row), then that track's comments, the latest review, sharing and Delete.
// `?song=<id>` selects a track, `?v=N` a version of it (#87) and `?t=` a start time (#93); the old song page redirects
// here. Add track stays the page's one primary action. Studio members only: scoped to the user's own workspace, not
// just RLS, because a song guest can read a project too (ADR 0017); a foreign project is simply not found.
export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { song: songParam, v, t: at } = await searchParams;
  if (!isUuid(id)) notFound();

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, title, artist, archived_at, project_studio_notes (client_name), songs!songs_project_fkey (id, title, position, created_at, current_version_id, next_version_number, mix_versions!mix_versions_song_id_fkey (id, version_number, position, name, object_key, original_filename, size_bytes, duration_ms, peaks, loudness, integrated_lufs, sample_peak_dbfs, created_at, comments!comments_song_id_version_id_fkey (count), review_actions!review_actions_song_id_version_id_fkey (count)), comments!comments_song_id_fkey (count))",
    )
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.songs);
  const clientName = project.project_studio_notes[0]?.client_name ?? null;
  // The project's active share link, if any (readable only by studio members, via RLS). #20: one link per project.
  const { data: link, error: linkError } = await supabase
    .from("share_links")
    .select("token")
    .eq("project_id", project.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (linkError) throw linkError;
  // Built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
  // On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection:
  // send clients links copied on production.
  const shareUrl = link ? `${siteUrl()}/s/${link.token}` : null;
  const comments = (t: (typeof tracks)[number]) => t.comments[0]?.count ?? 0;

  // Review status per track (ADR 0020, #93) and the latest submitted review (the full record is #235).
  const [statusRows, latest] = await Promise.all([
    getReviewStatus(project.id),
    supabase
      .from("review_submissions")
      .select("id, note, display_name, created_at, recorded_by, arrived_via, review_actions (song_id, action)")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (latest.error) throw latest.error;
  const statusOf = new Map(statusRows.map((r) => [r.song_id, trackStatus(r)]));
  const requestsOf = new Map(statusRows.map((r) => [r.song_id, r.requests ?? []]));
  const approvalsOf = new Map(statusRows.map((r) => [r.song_id, r.live_approvals ?? []]));
  const approved = approvedCount(tracks.map((t) => statusOf.get(t.id) ?? trackStatus(undefined)));
  const review = latest.data;
  const titleOf = new Map(tracks.map((t) => [t.id, t.title]));
  const reviewed = (action: string) =>
    (review?.review_actions ?? []).filter((a) => a.action === action).map((a) => titleOf.get(a.song_id) ?? "a deleted track");

  // The selected track (#246): `?song=<id>`, any track of this project, even one with no mix yet; else the first with one.
  const open = pickStudioTrack(
    tracks.map((t) => ({ id: t.id, playable: t.mix_versions.length > 0 })),
    songParam,
  );
  const song = open === -1 ? null : tracks[open];
  const album = tracks.length > 1;
  // `?v=N` opens that version (#87), else the track's current version (#90).
  const mix = song ? pickVersion(song.mix_versions, v, song.current_version_id) : null;
  const current = song ? currentVersion(song.mix_versions, song.current_version_id) : null;
  // A fresh 1-hour signed URL on every request (ADR 0003): reloading restores playback.
  const [audioUrl, songComments, user] = await Promise.all([
    mix ? presignPlayback(mix.object_key) : null,
    song && mix ? getSongComments(song.id) : {},
    getSessionUser(),
  ]);
  // Tracks a recorded review can cover (#178): those with a current version.
  const recordable = tracks.flatMap((t) => {
    const cur = currentVersion(t.mix_versions, t.current_version_id);
    return cur ? [{ id: t.id, title: t.title, versionId: cur.id, versionNumber: cur.version_number }] : [];
  });
  const trackIds = tracks.map((t) => t.id);
  // Who recorded the latest review: this user's own name, else the label project_review_status gives members for the
  // same client's verdicts (recorder_label), so the card and the track statuses agree.
  const statusLabel = (name: string) =>
    statusRows.flatMap((r) => [
      ...(r.approved_by === name && r.approved_recorder ? [r.approved_recorder] : []),
      ...(r.requests ?? []).filter((q) => q.name === name && q.recorder).map((q) => q.recorder!),
    ])[0];
  const recorder = review?.recorded_by
    ? review.recorded_by === user?.id
      ? ((await supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle()).data?.display_name ?? "you")
      : (statusLabel(review.display_name) ?? "the studio")
    : null;
  const actionsFor = (t: (typeof tracks)[number]): Omit<TrackActionsProps, "projectId" | "songId" | "title"> => ({
    nextVersion: t.next_version_number,
    versionCount: t.mix_versions.length,
    commentCount: comments(t),
    approvals: approvalsOf.get(t.id) ?? [],
  });
  // Manage versions (#138): what would block deleting each version (the database refuses it either way).
  const managedVersions = (t: (typeof tracks)[number]) => ({
    versions: t.mix_versions.map((m) => ({
      id: m.id,
      version_number: m.version_number,
      position: m.position,
      name: m.name,
      original_filename: m.original_filename,
      created_at: m.created_at,
      comments: m.comments[0]?.count ?? 0,
      reviewed: (m.review_actions[0]?.count ?? 0) > 0,
    })),
    currentId: currentVersion(t.mix_versions, t.current_version_id)?.id ?? null,
  });

  const sheet = album ? (
    <StudioSheet
      projectId={project.id}
      selected={open}
      tracks={tracks.map((t) => {
        const cur = currentVersion(t.mix_versions, t.current_version_id);
        const status = statusOf.get(t.id) ?? trackStatus(undefined);
        const requests = requestsOf.get(t.id) ?? [];
        const n = t.mix_versions.length;
        return {
          id: t.id,
          title: t.title,
          href: trackHref(project.id, t.id),
          sub: cur
            ? [cur.duration_ms !== null && formatDuration(cur.duration_ms), n > 1 && `${n} versions`].filter(Boolean).join(" · ") ||
              cur.name
            : "No mix yet",
          playable: n > 0,
          version: cur ? `v${cur.version_number}` : null,
          comments: comments(t),
          status: status.kind === "none" ? null : <StatusCell status={status} />,
          requests:
            requests.length > 0 ? (
              <ChangeRequests projectId={project.id} songId={t.id} requests={requests} durationMs={cur?.duration_ms ?? null} />
            ) : null,
          actions: actionsFor(t),
        };
      })}
    />
  ) : null;
  // A single has no sheet: its status and change requests go above the player, its actions into the player (mockup A).
  const singleStatus = !album && song ? (statusOf.get(song.id) ?? trackStatus(undefined)) : null;
  const singleRequests = !album && song ? (requestsOf.get(song.id) ?? []) : [];

  return (
    <main className="flex flex-col gap-6">
      {project.archived_at && <ArchivedBanner projectId={project.id} archivedAt={project.archived_at} clientName={clientName} />}
      {/* Keyed by the track count: deleting a track from its ⋯ menu re-renders this page, and the alert reads on mount. */}
      <DeletedAlert key={tracks.length} />
      {/* PageHeader's layout, written out: Edit details opens a <dialog>, which can't sit inside its meta <p>. */}
      <div className="flex items-end justify-between gap-4 max-sm:flex-col max-sm:items-start">
        <div className="flex flex-col gap-1">
          <Link href="/projects" className="text-sm text-subtle hover:text-foreground">
            ← Projects
          </Link>
          <h1 className="text-title font-semibold">{project.title}</h1>
          <p className="text-sm text-subtle">
            <span>{[project.artist, trackCount(tracks.length)].filter(Boolean).join(" · ")}</span>
            {approved && <span className="text-foreground"> · {approved}</span>}
          </p>
          <div className="flex flex-wrap items-baseline gap-x-3 text-sm text-subtle">
            {clientName && (
              <span>
                Client: {clientName}
                <StudioOnly />
              </span>
            )}
            <EditDetails projectId={project.id} title={project.title} artist={project.artist} clientName={clientName} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {recordable.length > 0 && <RecordReview projectId={project.id} tracks={recordable} trackIds={trackIds} clientName={clientName} />}
          <ButtonLink href={`/projects/${project.id}/tracks/new`} variant="primary">
            Add track
          </ButtonLink>
        </div>
      </div>

      {song && (album || song.title !== project.title || (singleStatus && singleStatus.kind !== "none")) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="min-w-0 text-heading font-semibold">
            <TrackTitle
              songId={song.id}
              title={song.title}
              heading
              prefix={
                album && (
                  <TrackPlace
                    projectId={project.id}
                    trackIds={trackIds}
                    songId={song.id}
                    format="number"
                    className="mr-2.5 shrink-0 font-mono font-medium text-subtle"
                  />
                )
              }
              inputClassName="h-9 text-base font-normal"
            />
          </div>
          {album ? (
            <TrackPlace projectId={project.id} trackIds={trackIds} songId={song.id} format="of" className="shrink-0 text-sm text-subtle" />
          ) : (
            singleStatus &&
            singleStatus.kind !== "none" && (
              <span className="flex flex-wrap items-center gap-1.5" data-testid="track-status">
                <StatusCell status={singleStatus} />
              </span>
            )
          )}
        </div>
      )}
      {singleRequests.length > 0 && song && (
        <ChangeRequests
          projectId={project.id}
          songId={song.id}
          requests={singleRequests}
          durationMs={current?.duration_ms ?? null}
        />
      )}

      {!song ? (
        <section aria-label="Tracks" className="flex flex-col gap-1 rounded-card border border-dashed border-line-strong p-4">
          <h2 className="font-medium">No tracks yet</h2>
          <p className="text-sm text-subtle">Add the first track, or delete the project.</p>
        </section>
      ) : mix && audioUrl ? (
        <MixCard
          // Another track starts a fresh player and composer.
          key={song.id}
          songId={song.id}
          versions={song.mix_versions}
          initialVersionId={mix.id}
          currentVersionId={current?.id ?? mix.id}
          canSetCurrent={true}
          audioUrl={audioUrl}
          comments={songComments}
          commenter={await getCommenter(user)}
          postVariant="secondary"
          between={sheet}
          actions={album ? undefined : <TrackActionsBar projectId={project.id} songId={song.id} title={song.title} {...actionsFor(song)} />}
          startMs={startAt(at)} // `?t=81` opens at 1:21: times in a change request link here (#93)
        />
      ) : (
        <>
          <section
            aria-label="Mix"
            className="flex flex-col items-start gap-3 rounded-card border border-dashed border-line-strong p-4"
          >
            <div className="flex w-full flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <h2 className="font-medium">No mix uploaded yet</h2>
                <p className="text-sm text-subtle">
                  Upload the first mix for {song.title}. Your client hears it as soon as it finishes.
                </p>
              </div>
              <TrackActionsBar projectId={project.id} songId={song.id} title={song.title} {...actionsFor(song)} />
            </div>
          </section>
          {sheet}
        </>
      )}

      {/* Outside the player and the sheet, which remount when the newest version is deleted (#138). */}
      {tracks.map((t) =>
        t.mix_versions.length > 0 ? <ManageVersionsDialog key={t.id} songId={t.id} title={t.title} {...managedVersions(t)} /> : null,
      )}

      {review && (
        <section aria-label="Latest review" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-heading font-semibold">Latest review</h2>
            <span className="text-sm text-subtle">
              {[review.display_name, recorder && `recorded by ${recorder}`, arrivedPhrase(review.arrived_via)].filter(Boolean).join(" · ")} ·{" "}
              <LocalDate iso={review.created_at} />
            </span>
          </div>
          {(reviewed("approve").length > 0 || reviewed("request_changes").length > 0) && (
            <p className="flex flex-wrap gap-x-3 text-sm">
              {reviewed("approve").length > 0 && <span className="text-success">Approved {nameList(reviewed("approve"))}</span>}
              {reviewed("request_changes").length > 0 && (
                <span className="text-danger">Changes requested on {nameList(reviewed("request_changes"))}</span>
              )}
            </p>
          )}
          {review.note && <p className="whitespace-pre-wrap border-l-2 border-line-strong pl-2.5">{review.note}</p>}
          <p className="text-xs text-subtle">
            {recorder
              ? `${recorder === "you" ? "You" : recorder} recorded this for ${review.display_name}, who reviewed outside Mixdown.`
              : "Names are typed by your client and aren't verified."}
          </p>
        </section>
      )}

      <SharePanel projectId={project.id} projectTitle={project.title} url={shareUrl} />

      <ArchiveProject projectId={project.id} archived={project.archived_at !== null} />
      <DeleteProject
        projectId={project.id}
        title={project.title}
        trackTitles={tracks.map((t) => t.title)}
        versionCount={tracks.reduce((n, t) => n + t.mix_versions.length, 0)}
        commentCount={tracks.reduce((n, t) => n + comments(t), 0)}
        activeLinkCount={link ? 1 : 0}
      />
    </main>
  );
}
