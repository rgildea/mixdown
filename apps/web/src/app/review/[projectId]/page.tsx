import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { captchaKey } from "@/lib/env";
import { presignPlayback } from "@/lib/r2";
import { VersionCard } from "@/components/version-card";
import { ProjectPlayer, type NextTrack } from "@/components/project-player";
import { getCommenter, getCurrentVersionCommentCounts, getMyComments, getProjectAvatars, getTrackComments } from "@/lib/comments";
import { cx, EmptyState } from "@/components/ui";
import { ClientPreviewLine, ReviewHeader } from "@/components/review-header";
import { BetaFooter } from "@/components/terms-note";
import { currentVersion, pickVersion, playLabel } from "@/lib/version-rules";
import { neighbourTracks, pageTitle, pickTrack, sortTracks, trackCount, trackNumber } from "@/lib/project-rules";
import { isUuid, threadCount } from "@/lib/comment-rules";
import { ReviewSheet } from "./review-sheet";
import { ReviewProvider, type ReviewTrack } from "./review-context";
import { ReviewVerdict } from "./review-verdict";
import { ReviewBar } from "./review-bar";
import { RecordOpen } from "./record-open";
import { RecordPlays } from "./record-plays";
import { getReviewStatus } from "@/lib/reviews";
import { newMixes } from "@/lib/new-mix-rules";
import { CommentCountProvider, CommentsLink } from "@/components/comments-link";
import { getProjectStudioName, getProjectTitle } from "@/lib/workspace";
import { clientFiles, isDelivered } from "@/lib/delivery-rules";
import { fileInfoLine } from "@/lib/file-info-rules";
import { DeliveryFiles } from "@/components/delivery-files";
import { LocalDate } from "@/components/local-date";
import { lastOpenMoment } from "@/lib/link-rules";

// The browser tab names the project and its studio once the studio has a name (#80): "Night drive · Northside Studio".
// Without one, "Night drive · Mixdown" (#686). Same access as the page: RLS and project_studio_name return nothing to
// anyone else.
export async function generateMetadata({ params }: PageProps<"/review/[projectId]">): Promise<Metadata> {
  const { projectId } = await params;
  const robots = { index: false };
  if (!(await getSessionUser())) return { robots };
  const title = await getProjectTitle(projectId);
  if (!title) return { robots };
  const studio = await getProjectStudioName(projectId);
  return { title: studio ? `${title} · ${studio}` : pageTitle(title), robots };
}

// The client's view of a shared project (#20, ADR 0017, mockup A2): the open track's player, the project's track sheet
// beneath it, then that track's comments. Access comes only from RLS: a studio member, or a guest whose grant's link is
// still active, checked live (a track added later shows up; revoking cuts off every track). Revoked and never-granted
// look the same (404); a client whose own link has closed is sent to its closed page (#608).
export default async function ReviewPage({ params, searchParams }: PageProps<"/review/[projectId]">) {
  const { projectId } = await params;
  const { track: trackParam, v } = await searchParams;
  if (!isUuid(projectId)) notFound();
  const user = await getSessionUser();
  if (!user) notFound();

  const supabase = await createClient();
  // Never project_studio_notes: the studio's client name isn't for clients (RLS returns no rows to them anyway).
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, title, artist, workspace_id, tracks!tracks_project_fkey (id, title, position, created_at, current_version_id, versions!versions_track_id_fkey (id, version_number, position, name, object_key, playback_object_key, size_bytes, duration_ms, peaks, loudness, integrated_lufs, sample_peak_dbfs, short_term_max_lufs, loudness_range_lu, true_peak_dbtp, dr, mime_type, playback_kind, source_sample_format, source_bits, sample_rate, channels, bit_rate_kbps, created_at), comments!comments_track_id_fkey (count))",
    )
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!project) {
    // A client whose own link has closed (#608, ADR 0028 point 4) goes to its landing, which says so; anyone else, a
    // revoked client included, gets the 404.
    const { data: token, error: stateError } = await supabase.rpc("my_link_state", { p_project_id: projectId });
    if (stateError) console.error("my_link_state:", stateError.code, stateError.message);
    if (token) redirect(`/s/${token}`);
    notFound();
  }

  // No account yet (#1008): offered one after a review, and asked at the name field.
  const signIn = { guest: !user.email, captchaKey: captchaKey() };

  const tracks = sortTracks(project.tracks);
  const open = pickTrack(
    tracks.map((t) => ({ id: t.id, playable: t.versions.length > 0 })),
    trackParam,
  );
  const track = open === -1 ? null : tracks[open];
  const album = tracks.length > 1;
  const hasRecord = tracks.some((t) => t.current_version_id);
  // The player's Previous / Next (#105): the nearest tracks with a mix, on an album.
  const near = neighbourTracks(tracks.map((t) => ({ playable: t.versions.length > 0 })), open);
  const trackLink = (i: number | null) => (i === null ? null : { title: tracks[i].title, href: `/review/${project.id}?track=${tracks[i].id}` });
  // What plays on after this track (#432): the next track with a mix, its current version (the client's copy of it).
  const nextTrack = ((): NextTrack | null => {
    const i = album ? near.next : null;
    const cur = i === null ? null : currentVersion(tracks[i].versions, tracks[i].current_version_id);
    return i === null || !cur
      ? null
      : { trackId: tracks[i].id, versionId: cur.id, title: tracks[i].title, number: trackNumber(i), href: trackLink(i)!.href, durationMs: cur.duration_ms };
  })();

  // Clients see every version (ADR 0003). `?v=N` opens that one (#87), else the current version the studio picked (#90).
  const version = track ? pickVersion(track.versions, v, track.current_version_id) : null;
  const current = track ? currentVersion(track.versions, track.current_version_id) : null;
  // What this caller hears of each of the track's versions, and whether the current one downloads: the database's call
  // (version_audio, #427). On a Preview project a client gets the preview; a version whose preview isn't made yet
  // renders an empty source, which the player reports as not ready (never the original).
  const { data: audioRows, error: audioError } = track
    ? await supabase.rpc("version_audio", { p_version_ids: track.versions.map((x) => x.id) })
    : { data: [], error: null };
  if (audioError) throw audioError;
  const audioOf = new Map((audioRows ?? []).map((r) => [r.version_id, r]));
  const playKey = version ? audioOf.get(version.id)?.object_key : null;
  // When it's signed (#432): the deck re-signs it once stale, even on a page restored by Back.
  const signedAt = new Date().getTime();
  const audioUrl = version ? (playKey ? await presignPlayback(playKey) : "") : null;
  const [comments, avatars] =
    track && version ? await Promise.all([getTrackComments(track.id), getProjectAvatars(tracks.map((t) => t.id))]) : [{}, {}];

  const currentIds = tracks.flatMap((t) => (t.current_version_id ? [t.current_version_id] : []));
  const [reviewStatus, membership, commenter, counts, studio, linkSettings, emailStatus, delivery] = await Promise.all([
    getReviewStatus(project.id),
    supabase.from("workspace_members").select("user_id").eq("workspace_id", project.workspace_id).eq("user_id", user.id).maybeSingle(),
    getCommenter(user),
    // The reviewer's own comments on each track's current version (#292): Request changes needs one (#637).
    getCurrentVersionCommentCounts(currentIds, user.id),
    getProjectStudioName(project.id),
    // The settings of the client's own link (#230): its message and Comments switch. Clients can't read share_links.
    supabase.rpc("review_link_settings", { p_project_id: project.id }).maybeSingle(),
    // The client's own new-version email address (#262); no row for a studio member (no grant).
    supabase.rpc("version_email_status", { p_project_id: project.id }).maybeSingle(),
    // The project's delivery (#359): released, locked until paid, withdrawn, or nothing before release.
    supabase.rpc("client_delivery", { p_project_id: project.id }),
  ]);
  if (delivery.error) throw delivery.error;
  const files = clientFiles(delivery.data);
  // What each file is (#946), for the Files card.
  const infoOf = Object.fromEntries(tracks.flatMap((t) => t.versions.map((x) => [x.id, fileInfoLine(x)])));
  // Released or waiting on payment (#583): the files lead the page and the review bar folds to one line (#624).
  const released = files.state === "released" || files.state === "locked";
  // One way to download (#583, finding 8): the Files card has the delivered versions, so the player's own Download goes
  // on those. Any other version (one uploaded after the release, on an Open project) is the database's call, as before
  // (#427).
  const downloads = !!(current && audioOf.get(current.id)?.can_download) && !isDelivered(files, current?.id);
  if (emailStatus.error) throw emailStatus.error;
  if (linkSettings.error) throw linkSettings.error;
  const link = linkSettings.data;
  if (membership.error) throw membership.error;
  const myComments = counts.mine;
  // Comments and reviews off for the link's clients (#230, #639): listening only. Studio members opening the link still
  // comment.
  const commentsOff = link?.clients_can_comment === false && !membership.data;
  // The link's closing date, while it's open (#608): no row once it has passed, so the page never shows a past one.
  const openUntil = link?.expires_at ?? null;

  // The tracks with a new mix for this client (#927). None for anyone who can't review, nor once the files lead the page:
  // their comments aren't read then.
  const waiting =
    membership.data || commentsOff || released ? [] : newMixes(tracks, reviewStatus, await getMyComments(project.id, user.id));
  // Opened with no track (a bookmark): on the first one that waits. Only as the page loads: a refresh after a comment or a
  // review must not move the client to another track.
  if (waiting.length > 0 && trackParam === undefined && (await headers()).get("sec-fetch-dest") === "document") {
    redirect(`/review/${project.id}?track=${waiting[0].trackId}`);
  }
  const newMix = waiting.find((m) => m.trackId === track?.id);

  const reviewTracks: ReviewTrack[] = tracks.map((t) => {
    const cur = currentVersion(t.versions, t.current_version_id);
    return {
      id: t.id,
      title: t.title,
      durationMs: cur?.duration_ms ?? null,
      currentVersionId: cur?.id ?? null,
      currentVersionNumber: cur?.version_number ?? null,
      // Its released file (#603): the delivered version is one of the track's (the approved one, or its render).
      file: (() => {
        if (!released) return null;
        const f = files.files.find((x) => !x.extra && t.versions.some((v) => v.id === x.versionId));
        return f ? { itemId: f.id, fileName: f.fileName, locked: files.state === "locked" } : null;
      })(),
    };
  });

  // The track sheet, between the player and the comments (#20; tags only since #624). On a single there's no sheet.
  const sheet = (
    <ReviewSheet
      signIn={signIn}
      checksumsOnRecord={files.state === "released" && files.checksumsOnRecord}
      versionEmail={!membership.data && emailStatus.data ? { email: emailStatus.data.email, atCap: emailStatus.data.at_cap } : null}
    />
  );

  // The "N comments ↓" link to the Comments card in one column (#471): on the track's heading, or, for a single with
  // none, at the end of the meta line.
  const commentsLink = !!(track && version && audioUrl !== null);
  const linkInMeta = commentsLink && !album && track?.title === project.title;

  return (
    <div className="mx-auto flex w-full max-w-wide flex-col gap-6 px-4 py-8 sm:px-6">
      {/* #83, mockup A: an engineer's own header, a client's mark; a studio member also sees it's the client's page. */}
      <ReviewHeader user={user} />
      {membership.data ? <ClientPreviewLine projectId={project.id} /> : <RecordOpen projectId={project.id} />}
      <main className="flex flex-col gap-6">
        {/* One deck for the page (#432): it outlives the track's player, so a track change keeps playing. */}
        {/* The client's review (#624, #539 B): the verdict in the player, the bar along the bottom, tags in the sheet. */}
        <ReviewProvider
          projectId={project.id}
          tracks={reviewTracks}
          open={open}
          reviewStatus={reviewStatus}
          initialName={commenter.name}
          canReview={!membership.data}
          commentsOff={commentsOff}
          myComments={myComments}
          newMixes={waiting}
          studio={studio}
          recordHref={`/review/${project.id}/record`}
          released={released}
        >
        <ProjectPlayer
          track={
            track && version && audioUrl !== null
              ? { trackId: track.id, versionId: version.id, audioUrl, signedAt, label: playLabel(version), durationMs: version.duration_ms, next: nextTrack }
              : null
          }
        >
        {/* What they played, for the studio (#454): a member's own plays aren't recorded. */}
        {!membership.data && <RecordPlays />}
        <CommentCountProvider initial={version ? threadCount(comments[version.id] ?? []) : 0} versionId={version?.id ?? null} replies={newMix?.replies}>
          <div className="flex flex-col gap-1">
            {/* Who sent it (#80, mockup A): one quiet line once the studio has a name; none until then. */}
            {studio && (
              <p className="break-words text-sm text-subtle">
                From <span className="font-medium text-foreground">{studio}</span>
              </p>
            )}
            <h1 className="text-title font-semibold">{project.title}</h1>
            {/* The project's artist (ADR 0017), never the studio's client name; then the Approval record once there's a mix to
                review (mockup 398 client-review-B, #465). */}
            {(project.artist || album || openUntil || hasRecord || linkInMeta) && (
              // Only the link, which hides in two panes: the line goes with it.
              <p className={cx("text-sm text-subtle", !(project.artist || album || openUntil || hasRecord) && "xl:hidden")}>
                {[project.artist, album && trackCount(tracks.length)].filter(Boolean).join(" · ")}
                {/* The link's closing date (#608, flow review #538 C7): the last day it's open, in the client's time zone. */}
                {openUntil && (
                  <span data-testid="open-until">
                    {(project.artist || album) && " · "}
                    Open until <LocalDate iso={lastOpenMoment(openUntil)} format="day" />
                  </span>
                )}
                {hasRecord && (
                  <>
                    {(project.artist || album || openUntil) && " · "}
                    <Link
                      href={`/review/${project.id}/record`}
                      className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground"
                    >
                      Approval record
                    </Link>
                  </>
                )}
                {/* A single with no heading: the link ends the meta line (#471). */}
                {linkInMeta && <CommentsLink separator={!!(project.artist || album || openUntil || hasRecord)} />}
              </p>
            )}
          </div>

          {/* The Files card (#359; #583, flow review #541 option A): it leads the page across the full width, above the
              studio's message and the track heading, on every track, because the files are the project's. */}
          {files.state !== "none" && (
            <DeliveryFiles files={files} studio={studio} recordHref={`/review/${project.id}/record`} projectTitle={project.title} tracksInSheet={album} infoOf={infoOf} canClaim={!membership.data} />
          )}

          {/* The studio's message to the client (#230, mockup 230-client): under the title on every track, with who it's
              from and a grey bar (it isn't an action). Plain text, line breaks kept. No message, no card. */}
          {link?.client_message && (
            <section
              aria-label="Message from the studio"
              className="flex flex-col gap-1.5 rounded-card border border-line bg-surface px-4 py-3.5 shadow-[inset_3px_0_0_var(--line-active)]"
            >
              <p className="flex items-center gap-1.5 text-xs text-subtle">
                <SpeechIcon />
                {link.client_message_from || studio ? (
                  <span className="break-words">
                    {link.client_message_from && <b className="font-medium text-foreground">{link.client_message_from}</b>}
                    {link.client_message_from && studio && " · "}
                    {studio}
                  </span>
                ) : (
                  <span>From your engineer</span>
                )}
              </p>
              <p className="whitespace-pre-wrap break-words">{link.client_message}</p>
            </section>
          )}

          {/* The track's own heading on an album, or on a one-track project whose track has another name. */}
          {track && (album || track.title !== project.title) && (
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-heading font-semibold">
                {album && <span className="mr-2.5 font-mono font-medium text-subtle">{trackNumber(open)}</span>}
                {track.title}
              </h2>
              {(album || commentsLink) && (
                <span className="shrink-0 text-sm text-subtle">
                  {/* Its own element, so "Track 2 of 3" is findable as it stands. */}
                  {album && <span>{`Track ${open + 1} of ${tracks.length}`}</span>}
                  {commentsLink && <CommentsLink separator={album} />}
                </span>
              )}
            </div>
          )}

          {track && version && audioUrl !== null ? (
            <VersionCard
              // A new track starts a fresh player and composer.
              key={track.id}
              trackId={track.id}
              versions={track.versions.map((x) => ({ ...x, client_preview: audioOf.get(x.id)?.source !== "original" }))}
              downloads={downloads}
              studio={studio}
              signIn={signIn}
              initialVersionId={version.id}
              currentVersionId={current?.id ?? version.id}
              canSetCurrent={false}
              comments={comments}
              avatars={avatars}
              commenter={commenter}
              postVariant="secondary"
              commentsOff={commentsOff}
              previewUntilPaid={files.state === "locked"}
              between={sheet}
              verdict={<ReviewVerdict trackId={track.id} />}
              newMix={newMix}
              nowPlaying={{ title: track.title, artist: project.artist || project.title, album: project.title }}
              tracks={album ? { prev: trackLink(near.prev), next: trackLink(near.next) } : undefined}
            />
          ) : (
            <>
              <EmptyState
                aria-label="Mix"
                title={track ? "No mix has been uploaded for this track yet." : "No tracks have been shared yet."}
              />
              {sheet}
            </>
          )}
        </CommentCountProvider>
        </ProjectPlayer>
        <BetaFooter note="The studio can see when this link was opened and what was played." />
        <ReviewBar />
        </ReviewProvider>
      </main>
    </div>
  );
}

/** The speech bubble before who a message is from (mockup 230-client). */
function SpeechIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0 text-muted">
      <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinejoin="round" />
    </svg>
  );
}
