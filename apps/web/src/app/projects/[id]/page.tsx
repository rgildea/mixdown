import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace, getStudioProjectTitle } from "@/lib/workspace";
import { formatDuration } from "@/lib/waveform-rules";
import { currentVersion, pickVersion, playbackObjectKey, playLabel } from "@/lib/version-rules";
import { isUuid, threadCount, type CommentRow } from "@/lib/comment-rules";
import { headerAction, neighbourTracks, pageTitle, pickStudioTrack, sortTracks, trackCount, trackHref, trackNumber } from "@/lib/project-rules";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback } from "@/lib/r2";
import { VersionCard } from "@/components/version-card";
import { ProjectPlayer, type NextTrack } from "@/components/project-player";
import { getCommenter, getCurrentVersionCommentCounts, getProjectAvatars, getTrackComments } from "@/lib/comments";
import { StudioSheet } from "./studio-sheet";
import { TrackTitle } from "./track-title";
import { ManageVersionsDialog } from "./manage-versions";
import { ManageVersionsProvider } from "@/components/manage-versions-context";
import { TrackActionsBar, type TrackActionsProps } from "./track-actions";
import { DeletedAlert } from "@/components/deleted-alert";
import { StudioOnly } from "@/components/studio-only";
import { ButtonLink } from "@/components/ui";
import { ArchivedBanner } from "./archive-project";
import { ProjectMenu } from "./project-menu";
import { ShareButton } from "./share-panel";
import { isClosed } from "@/lib/link-rules";
import { isClientAccess } from "@/lib/access-rules";
import { siteUrl } from "@/lib/site-url";
import { getReviewStatus } from "@/lib/reviews";
import { getProjectPlays } from "@/lib/plays";
import { playedDetail, playedLine } from "@/lib/play-rules";
import { showsReviewNotes, startAt, trackStatus, unplayedLine, withdrawnLine } from "@/lib/review-rules";
import { ReviewNotes, type ReviewNote } from "./review-notes";
import { StageLine } from "./stage-line";
import { partlyApproved, projectStage } from "@/lib/stage-rules";
import { DeliveredStatus, StatusCell, UnplayedLine, WithdrawnLine } from "@/components/review-status";
import { deliveredOnly, newerThanDelivered, renderAsk } from "@/lib/delivery-rules";
import { NewerThanDelivered } from "./delivery-notices";
import { PreviewNotice, PreviewRefresh } from "./preview-notice";
import { isPreviewState, refreshEveryMs, type PreviewState } from "@/lib/audio-job-rules";
import { ChangeRequests } from "@/components/change-requests";
import { DropNotices, EmptyProject, NewTracksSlot, PlayerDropEdge, ProjectDrop } from "./project-drop";
import { playerTarget } from "@/lib/drop-rules";
import { AddTracksButton, AddTracksProvider } from "./add-tracks";
import { NoMixSlot } from "./track-actions";
import { ExtraFilesLine, ExtraFilesProvider } from "./extra-files-dialog";
import type { ListedFile } from "./delivery/extra-files";
import { waitingFilesLine } from "@/lib/delivery-file-rules";
import { CommentCountProvider, CommentsLink } from "@/components/comments-link";

// "Night drive · Mixdown" (#686), whichever track is open: the page is the project.
export async function generateMetadata({ params }: PageProps<"/projects/[id]">): Promise<Metadata> {
  const { id } = await params;
  const title = await getStudioProjectTitle(id);
  return title ? { title: pageTitle(title) } : {};
}

// A project and its tracks (#199), reworked around one player (#246, mockup A): the selected track's player, the track
// sheet beneath it (Upload vN and ⋯ on every row; its last row the review notes, #290), then that track's comments.
// Sharing (#463) and the project's rare actions (#462) are in the header.
// `?track=<id>` selects a track, `?v=N` a version of it (#87) and `?t=` a start time (#93); the old track page redirects
// here. The header's one amber action follows the project's next step (headerAction, #696). Studio members only: scoped
// to the user's own workspace, not just RLS, because a track guest can read a project too (ADR 0017); a foreign project
// is simply not found.
/** How many reviews the page lists (#290); the full record is #235. */
const REVIEWS_SHOWN = 50;

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { track: trackParam, v, t: at, share } = await searchParams;
  if (!isUuid(id)) notFound();

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, title, artist, archived_at, client_access, payment_required, first_shared_at, project_studio_notes (client_name), tracks!tracks_project_fkey (id, title, position, created_at, current_version_id, next_version_number, versions!versions_track_id_fkey (id, version_number, position, name, object_key, playback_object_key, preview_object_key, original_filename, size_bytes, duration_ms, peaks, loudness, integrated_lufs, sample_peak_dbfs, short_term_max_lufs, loudness_range_lu, true_peak_dbtp, dr, mime_type, playback_kind, source_sample_format, source_bits, sample_rate, channels, bit_rate_kbps, playback_clipped_samples, created_at, sha256, delivers_for_version_id, comments!comments_track_id_version_id_fkey (count), review_actions!review_actions_track_id_version_id_fkey (count)), comments!comments_track_id_fkey (count))",
    )
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.tracks);
  const clientName = project.project_studio_notes[0]?.client_name ?? null;
  // The project's active share link, if any (readable only by studio members, via RLS). #20: one link per project.
  const { data: link, error: linkError } = await supabase
    .from("share_links")
    .select("id, token, created_at, client_message, clients_can_comment, expires_at, password_set_at, share_link_opens (last_opened_at)")
    .eq("project_id", project.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (linkError) throw linkError;
  // With no live link, when the last one was revoked: the Share dialog says so above Create link (#619).
  const { data: lastRevoked, error: revokedError } = link
    ? { data: null, error: null }
    : await supabase
        .from("share_links")
        .select("revoked_at")
        .eq("project_id", project.id)
        .not("revoked_at", "is", null)
        .order("revoked_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  if (revokedError) throw revokedError;
  // Clients' new-version email addresses on the live link (#262); revoking it clears them, so only it can hold any.
  const { data: emailRows, error: emailError } = link
    ? await supabase
        .from("project_access")
        .select("user_id, notify_email, notify_since")
        .eq("project_id", project.id)
        .eq("share_link_id", link.id)
        .not("notify_email", "is", null)
        .order("notify_since")
    : { data: [], error: null };
  if (emailError) throw emailError;
  // One line per address: a client who opted in on two devices holds it on two grants (oldest first, so it keeps the
  // first date). Remove clears it on both.
  const seen = new Set<string>();
  const versionEmails = (emailRows ?? []).flatMap((r) => {
    if (!r.notify_email || !r.notify_since || seen.has(r.notify_email.toLowerCase())) return [];
    seen.add(r.notify_email.toLowerCase());
    return [{ userId: r.user_id, email: r.notify_email, since: r.notify_since }];
  });
  const linkClosed = isClosed(link?.expires_at ?? null, new Date());
  // Built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
  // On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection:
  // send clients links copied on production.
  const shareUrl = link ? `${siteUrl()}/s/${link.token}` : null;
  const comments = (t: (typeof tracks)[number]) => t.comments[0]?.count ?? 0;

  // Review status per track (ADR 0020, #93) and the submitted reviews, newest first (#290; the full record is #235).
  // And the comments on each track's current version (#292): open ones are the studio's fix list; the viewer's own are
  // what a recorded Request changes can point to.
  const currentIds = tracks.flatMap((t) => (t.current_version_id ? [t.current_version_id] : []));
  const [statusRows, submitted, counts, delivered, extraFiles, plays] = await Promise.all([
    getReviewStatus(project.id),
    supabase
      .from("review_submissions")
      .select("id, note, display_name, created_at, recorded_by, arrived_via, review_actions (track_id, action)", { count: "exact" })
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(REVIEWS_SHOWN),
    getSessionUser().then((u) => getCurrentVersionCommentCounts(currentIds, u?.id ?? null)),
    // The active delivery (#103): what each track delivered, for its status and the project's stage (#229).
    supabase
      .from("deliveries")
      .select("id, payment, paid_at, payment_claimed_at, released_at, delivery_items (track_id, version_number, approved_version_number, delivery_file_id)")
      .eq("project_id", project.id)
      .is("withdrawn_at", null)
      .is("replaced_by", null)
      .maybeSingle(),
    // The project's extra delivery files (#358), for the Extra files dialog and the line saying what waits (#576).
    supabase
      .from("delivery_files")
      .select("id, file_name, size_bytes, sha256")
      .eq("project_id", project.id)
      .is("removed_at", null)
      .order("created_at")
      .order("file_name"),
    // What clients played (#454): nothing to say before the project is first shared.
    project.first_shared_at ? getProjectPlays(project.id) : null,
  ]);
  if (extraFiles.error) throw extraFiles.error;
  if (submitted.error) throw submitted.error;
  if (delivered.error) throw delivered.error;
  const delivery = delivered.data;
  // A Require payment delivery not yet marked paid (#94).
  const awaitingPayment = delivery?.payment === "required" && delivery.paid_at === null;
  // Each extra file, and whether the active delivery carries it (#576): with a delivery out, the dialog tags it.
  const releasedFileIds = new Set((delivery?.delivery_items ?? []).flatMap((i) => (i.delivery_file_id ? [i.delivery_file_id] : [])));
  const extras: ListedFile[] = extraFiles.data.map((f) => ({
    id: f.id,
    name: f.file_name,
    size: f.size_bytes,
    sha256: f.sha256,
    ...(delivery ? { released: releasedFileIds.has(f.id) } : {}),
  }));
  const extrasLine = waitingFilesLine(
    extras.map((f) => ({ size: f.size, released: f.released ?? false })),
    delivery !== null,
  );
  const deliveredOf = new Map(
    (delivery?.delivery_items ?? []).flatMap((i) =>
      // Version items only: an extra file (#358) names no track.
      i.track_id && i.version_number !== null ? [[i.track_id, { versionNumber: i.version_number, approvedVersion: i.approved_version_number }] as const] : [],
    ),
  );
  // Client previews still being made, given up, or too long (ADR 0026, #455): only versions without one can be any. Shown
  // only where clients hear the preview; on a full-quality project it's made without a word (#847).
  const waiting =
    project.client_access === "preview"
      ? tracks.flatMap((t) => t.versions.filter((v) => !v.preview_object_key).map((v) => v.id))
      : [];
  const previewStates = new Map<string, PreviewState>();
  if (waiting.length > 0) {
    const { data: states, error: statesError } = await supabase.rpc("version_preview_states", { p_version_ids: waiting });
    // Cosmetic: without the states the rows just don't show the line.
    if (statesError) console.error("project page: preview states:", statesError.code, statesError.message);
    for (const r of states ?? []) if (isPreviewState(r.state)) previewStates.set(r.version_id, r.state);
  }
  const refreshMs = refreshEveryMs(previewStates.values());
  const previewNotice = (t: (typeof tracks)[number]) => {
    const vs = [...t.versions].sort((a, b) => a.version_number - b.version_number);
    // Waiting to retry reads as still being made: the engineer has nothing to do yet.
    const making = vs.filter((v) => ["making", "retrying"].includes(previewStates.get(v.id) ?? "")).map((v) => v.version_number);
    const gaveUp = vs.filter((v) => previewStates.get(v.id) === "gave_up").map((v) => ({ versionId: v.id, version: v.version_number }));
    // Over the 3-hour limit: no preview, ever, and no Try again (ADR 0026, point 8).
    const tooLong = vs.filter((v) => previewStates.get(v.id) === "too_long").map((v) => v.version_number);
    return making.length || gaveUp.length || tooLong.length ? (
      <PreviewNotice making={making} gaveUp={gaveUp} tooLong={tooLong} />
    ) : null;
  };
  /** A track's lines under its row: its client preview (#455), then delivery (#103). */
  const trackNotice = (t: (typeof tracks)[number]) => {
    const p = previewNotice(t);
    const d = deliveryNotice(t);
    return p && d ? (
      <div className="flex flex-col gap-2">
        {p}
        {d}
      </div>
    ) : (p ?? d);
  };
  // Who played a track's current version, on its line, and each version, in the picker (#454).
  const playedCurrent = (t: (typeof tracks)[number]) => {
    const cur = currentVersion(t.versions, t.current_version_id);
    if (!plays || !cur) return null;
    // The caution under the line already says that nobody played it (#956).
    if (!plays.has(cur.id) && unplayedLine(rowOf.get(t.id))) return null;
    return playedLine(plays.get(cur.id) ?? [], cur.duration_ms);
  };
  const everyPlay = plays ? [...plays.values()].flat() : [];
  const openOf = new Map(Object.entries(counts.open));
  const statusOf = new Map(statusRows.map((r) => [r.track_id, trackStatus(r)]));
  const requestsOf = new Map(statusRows.map((r) => [r.track_id, r.requests ?? []]));
  const approvalsOf = new Map(statusRows.map((r) => [r.track_id, r.live_approvals ?? []]));
  // The latest withdrawn approval of each track's current version (#235), linking to its block on the approval record.
  const rowOf = new Map(statusRows.map((r) => [r.track_id, r]));
  const recordHref = `/projects/${project.id}/record`;
  const withdrawnOf = (t: (typeof tracks)[number]) => {
    const w = withdrawnLine(rowOf.get(t.id), t.current_version_id);
    return w ? <WithdrawnLine withdrawn={w} href={`${recordHref}#track-${t.id}`} /> : null;
  };
  // A verdict from a client with no play of the version recorded (#956): the same link.
  const unplayedOf = (t: (typeof tracks)[number]) => {
    const text = unplayedLine(rowOf.get(t.id));
    return text ? <UnplayedLine text={text} href={`${recordHref}#track-${t.id}`} /> : null;
  };
  const playableCount = tracks.filter((t) => t.versions.length > 0).length;
  const statuses = tracks.map((t) => statusOf.get(t.id) ?? trackStatus(undefined));
  // The project's stage and whose turn it is (#229), as the Projects list works it out.
  const progress = {
    reviewable: statuses.filter((x) => x.kind !== "none").length,
    approved: statuses.filter((x) => x.kind === "approved").length,
    changes: statuses.filter((x) => x.kind === "changes").length,
  };
  const { stage, turn } = projectStage({
    ...progress,
    linkLive: link !== null && !linkClosed,
    delivery: delivery && { awaitingPayment, claimed: delivery.payment_claimed_at !== null },
  });
  const changed = stage === "changes" ? tracks.filter((_, i) => statuses[i].kind === "changes") : [];
  const partly = partlyApproved(progress);
  // The header's one amber button is the stage line's next step (#696); a closed link isn't live (#608).
  const amber = headerAction({ tracks: tracks.length, mixes: playableCount, liveLink: link !== null && !linkClosed, stage });
  // A track's status cell: what it delivered, when the active delivery lists it (#103), else its review status.
  const statusCell = (t: (typeof tracks)[number]) => {
    const status = statusOf.get(t.id) ?? trackStatus(undefined);
    const item = deliveredOf.get(t.id);
    if (item) return <DeliveredStatus item={item} status={status} />;
    return status.kind === "none" ? null : <StatusCell status={status} />;
  };
  // A single's status, only where it adds to the project's stage above it (#229): a delivery of another version, an
  // earlier version approved, or who approved, unless the review card below names them.
  const singleStatusCell = (t: (typeof tracks)[number]) => {
    const status = statusOf.get(t.id) ?? trackStatus(undefined);
    const item = deliveredOf.get(t.id);
    if (item) return deliveredOnly(item, status) ? null : statusCell(t);
    if (status.kind === "approved" && !notesShown) {
      return (
        <span className="text-sm text-subtle">
          Approved by {status.by}
          {status.recordedBy && ` · recorded by ${status.recordedBy}`}
        </span>
      );
    }
    return status.kind === "review" && status.approvedVersion !== null ? statusCell(t) : null;
  };
  const newestOf = (t: (typeof tracks)[number]) =>
    t.versions.reduce<(typeof t.versions)[number] | null>((a, b) => (a && a.version_number > b.version_number ? a : b), null);
  // The delivery line under a track (#103): "v3 is newer than delivered v2". Whether a new upload is a delivery render
  // is asked before it uploads (#585), so no question follows it.
  const deliveryNotice = (t: (typeof tracks)[number]) => {
    const item = deliveredOf.get(t.id);
    const newer = item ? newerThanDelivered(item, newestOf(t)) : null;
    return item && newer !== null ? <NewerThanDelivered projectId={project.id} newer={newer} delivered={item.versionNumber} /> : null;
  };
  // Upload vN of a track whose current version is approved asks first (#585): deliver it instead, or a new mix for review.
  const askOf = (t: (typeof tracks)[number]) => ({ renderAsk: renderAsk(rowOf.get(t.id)), delivered: deliveredOf.has(t.id) });
  const titleOf = new Map(tracks.map((t) => [t.id, t.title]));

  // The selected track (#246): `?track=<id>`, any track of this project, even one with no mix yet; else the
  // first with a change request when that's the next step (#229), else the first with a mix.
  const open = pickStudioTrack(
    tracks.map((t) => ({ id: t.id, playable: t.versions.length > 0 })),
    trackParam,
    changed[0]?.id,
  );
  const track = open === -1 ? null : tracks[open];
  const album = tracks.length > 1;
  // The player's Previous / Next (#105): the nearest tracks with a mix, on an album.
  const near = neighbourTracks(tracks.map((t) => ({ playable: t.versions.length > 0 })), open);
  const trackLink = (i: number | null) => (i === null ? null : { title: tracks[i].title, href: trackHref(project.id, tracks[i].id) });
  // `?v=N` opens that version (#87), else the track's current version (#90).
  const version = track ? pickVersion(track.versions, v, track.current_version_id) : null;
  const current = track ? currentVersion(track.versions, track.current_version_id) : null;
  // A fresh 1-hour signed URL on every request (ADR 0003): reloading restores playback.
  // What plays on after this track (#432): the next track with a mix, its current version.
  const nextTrack = ((): NextTrack | null => {
    const i = album ? near.next : null;
    const cur = i === null ? null : currentVersion(tracks[i].versions, tracks[i].current_version_id);
    return i === null || !cur
      ? null
      : { trackId: tracks[i].id, versionId: cur.id, title: tracks[i].title, number: trackNumber(i), href: trackHref(project.id, tracks[i].id), durationMs: cur.duration_ms };
  })();
  // When the URL below is signed (#432): the deck re-signs it once stale, even on a page restored by Back.
  const signedAt = new Date().getTime();
  const [audioUrl, trackComments, avatars, user] = await Promise.all([
    version ? presignPlayback(playbackObjectKey(version)) : null,
    track && version ? getTrackComments(track.id) : {},
    track && version ? getProjectAvatars(tracks.map((t) => t.id)) : {},
    getSessionUser(),
  ]);
  // Tracks a recorded review can cover (#178): those with a current version.
  const recordable = tracks.flatMap((t) => {
    const cur = currentVersion(t.versions, t.current_version_id);
    return cur ? [{ id: t.id, title: t.title, versionId: cur.id, versionNumber: cur.version_number }] : [];
  });
  const myComments = counts.mine;
  const trackIds = tracks.map((t) => t.id);
  // Who recorded each review (#178), named as project_review_status names recorders to members (recorder_label), so the
  // notes and the STATUS column agree: this user's own profile name ("Studio" if blank). Another member's name isn't
  // readable here (profiles RLS: own row only), so their recordings say "another member" rather than guess by client name.
  const ownLabel = submitted.data.some((r) => r.recorded_by && r.recorded_by === user?.id)
    ? (await supabase.from("profiles").select("display_name").eq("user_id", user!.id).maybeSingle()).data?.display_name?.trim() ||
      "Studio"
    : null;
  const reviews: ReviewNote[] = submitted.data.map((r) => {
    const titles = (action: string) =>
      r.review_actions.filter((a) => a.action === action).map((a) => titleOf.get(a.track_id) ?? "a deleted track");
    return {
      id: r.id,
      note: r.note,
      displayName: r.display_name,
      createdAt: r.created_at,
      recorder: r.recorded_by ? (r.recorded_by === user?.id ? ownLabel : "another member") : null,
      arrivedVia: r.arrived_via,
      approved: titles("approve"),
      changes: titles("request_changes"),
    };
  });
  // The client's overall notes (#290), once a review has one (#584).
  const notesShown = showsReviewNotes(reviews, submitted.count ?? reviews.length);
  const actionsFor = (t: (typeof tracks)[number]): Omit<TrackActionsProps, "projectId" | "trackId" | "title"> => ({
    nextVersion: t.next_version_number,
    versionCount: t.versions.length,
    commentCount: comments(t),
    approvals: approvalsOf.get(t.id) ?? [],
  });
  // Manage versions (#138): what would block deleting each version (the database refuses it either way).
  const managedVersions = (t: (typeof tracks)[number]) => ({
    versions: t.versions.map((m) => ({
      id: m.id,
      version_number: m.version_number,
      position: m.position,
      name: m.name,
      original_filename: m.original_filename,
      created_at: m.created_at,
      comments: m.comments[0]?.count ?? 0,
      reviewed: (m.review_actions[0]?.count ?? 0) > 0,
    })),
    currentId: currentVersion(t.versions, t.current_version_id)?.id ?? null,
  });

  const sheet = album ? (
    <StudioSheet
      projectId={project.id}
      selected={open}
      footer={notesShown ? <ReviewNotes reviews={reviews} total={submitted.count ?? reviews.length} /> : null}
      tracks={tracks.map((t) => {
        const cur = currentVersion(t.versions, t.current_version_id);
        const requests = requestsOf.get(t.id) ?? [];
        const n = t.versions.length;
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
          currentVersionId: cur?.id ?? null,
          currentVersionNumber: cur?.version_number ?? null,
          openComments: openOf.get(t.id) ?? 0,
          resolvedComments: counts.resolved[t.id] ?? 0,
          played: playedCurrent(t),
          status: statusCell(t),
          approved: statusOf.get(t.id)?.kind === "approved",
          notice: trackNotice(t),
          requests,
          unplayed: unplayedOf(t),
          withdrawn: withdrawnOf(t),
          actions: actionsFor(t),
        };
      })}
    />
  ) : null;
  // A single has no sheet: its status and change requests go above the player, its actions into the player (mockup A).
  const singleStatus = !album && track ? singleStatusCell(track) : null;
  const singleNotice = !album && track ? trackNotice(track) : null;
  const singleRequests = !album && track ? (requestsOf.get(track.id) ?? []) : [];
  // A single whose title is the project's shows it once (#466).
  const singleTitled = !album && !!track && track.title === project.title;
  // The "N comments ↓" link to the Comments card in one column (#471), wherever the player shows.
  const commentsLink = !!(track && version && audioUrl);
  const byVersion: Record<string, readonly CommentRow[]> = trackComments;

  return (
    <main className="flex flex-col gap-6">
      {/* One deck for the page (#432): it outlives the track's player, so a track change keeps playing. */}
      <ProjectPlayer
        track={
          track && version && audioUrl
            ? { trackId: track.id, versionId: version.id, audioUrl, signedAt, label: playLabel(version), durationMs: version.duration_ms, next: nextTrack }
            : null
        }
      >
      <CommentCountProvider initial={version ? threadCount(byVersion[version.id] ?? []) : 0} versionId={version?.id ?? null}>
        {/* Files dropped on the page become new tracks; on a track row (#329) or the player (#769), its next version. */}
        {/* Manage versions opens from the track's ⋯ menu or the player's version picker (#138, ADR 0022). */}
        {refreshMs !== null && <PreviewRefresh everyMs={refreshMs} />}
        <ManageVersionsProvider>
          <ProjectDrop projectId={project.id} title={project.title} tracks={tracks.map((t) => ({ id: t.id, title: t.title, latestFile: newestOf(t)?.original_filename ?? null, nextVersion: t.next_version_number, ...askOf(t) }))}>
            <AddTracksProvider projectId={project.id} title={[project.title, project.artist].filter(Boolean).join(" · ")} trackCount={tracks.length}>
            {project.archived_at && <ArchivedBanner projectId={project.id} archivedAt={project.archived_at} clientName={clientName} />}
            {/* Keyed by the track count: deleting a track from its ⋯ menu re-renders this page, and the alert reads on mount. */}
            <DeletedAlert key={tracks.length} />
            {/* PageHeader's layout, written out: the client line carries a Studio only tag. */}
            <ExtraFilesProvider projectId={project.id} projectTitle={project.title} listed={extras} delivered={delivery !== null}>
            <div className="flex items-end justify-between gap-4 max-sm:flex-col max-sm:items-start">
              <div className="flex min-w-0 flex-col gap-1 wrap-break-word">
                <Link href="/projects" className="text-sm text-subtle hover:text-foreground">
                  ← Projects
                </Link>
                <h1 className="text-title font-semibold">{project.title}</h1>
                <StageLine
                  stage={stage}
                  turn={turn}
                  hasMix={playableCount > 0}
                  album={album}
                  changed={changed.map((t) => ({ title: t.title, href: trackHref(project.id, t.id) }))}
                  paymentRequired={project.payment_required}
                  link={link && { created_at: link.created_at, openedAt: link.share_link_opens?.last_opened_at ?? null }}
                  releasedAt={delivery?.released_at ?? null}
                  deliveryHref={`/projects/${project.id}/delivery`}
                />
                {/* What the project is, in one quiet line: nothing the stage line or the review card says (#229). */}
                <p className="text-sm text-subtle">
                  <span>{[project.artist, trackCount(tracks.length), !album && track && playedCurrent(track)].filter(Boolean).join(" · ")}</span>
                  {partly && <span className="text-foreground"> · {partly}</span>}
                  {clientName && (
                    <span>
                      {" "}· Client: {clientName}
                      <StudioOnly />
                    </span>
                  )}
                  {singleTitled && singleStatus && "\u2002"}
                  {singleTitled && singleStatus && (
                    <span className="my-0.5 inline-flex flex-wrap items-center gap-1.5 align-middle" data-testid="track-status">
                      {singleStatus}
                    </span>
                  )}
                  {/* A single with no heading row (#466): the link ends the project's meta line (#471). */}
                  {singleTitled && commentsLink && <CommentsLink separator />}
                </p>
                {singleTitled && track && unplayedOf(track)}
                {singleTitled && track && withdrawnOf(track)}
                {extrasLine && <ExtraFilesLine text={extrasLine} />}
              </div>
              {/* Share (#463), Release files (#103), Add track; the rare actions are in the ⋯ menu (#462). One of them is amber,
                  the project's next step (#696). The buttons keep one row and the text beside them wraps; at 320 px they take two, with ⋯
                  beside Add track, never alone (#683, #933). */}
              <div className="flex shrink-0 gap-2 max-sm:max-w-full max-sm:flex-wrap">
                {/* An empty project has nothing to share (#534, review finding S10), unless a link is out already. */}
                {(tracks.length > 0 || link !== null) && (
                <ShareButton
                  projectId={project.id}
                  projectTitle={project.title}
                  clientName={clientName}
                  url={shareUrl}
                  linkId={link?.id ?? null}
                  message={link?.client_message ?? null}
                  clientsCanComment={link?.clients_can_comment ?? true}
                  // The closing date (#608): a passed one means the link is closed, as the database decides it.
                  closesAt={link?.expires_at ?? null}
                  passwordOn={Boolean(link?.password_set_at)}
                  closed={linkClosed}
                  revokedAt={lastRevoked?.revoked_at ?? null}
                  filesReleased={delivery !== null}
                  versionEmails={versionEmails}
                  // What clients get before release (#427): asked on the first share, editable on the live link.
                  access={{
                    paid: project.first_shared_at ? project.payment_required : null,
                    access: isClientAccess(project.client_access) ? project.client_access : "listen",
                  }}
                  unpaidDelivery={awaitingPayment}
                  openOnLoad={share !== undefined}
                  primary={amber === "share"}
                />
                )}
                {/* Until a delivery is out (then the meta line links to it, #933). */}
                {!delivery && playableCount > 0 && (
                  <ButtonLink href={`/projects/${project.id}/delivery`} variant={amber === "release" ? "primary" : "secondary"}>
                    Release files
                  </ButtonLink>
                )}
                {/* An empty project's own empty state adds the first tracks (#534). */}
                <div className="flex gap-2">
                {tracks.length > 0 && <AddTracksButton />}
                <ProjectMenu
                  projectId={project.id}
                  title={project.title}
                  artist={project.artist}
                  clientName={clientName}
                  archived={project.archived_at !== null}
                  deliveryHref={delivery ? `/projects/${project.id}/delivery` : null}
                  // Every review, withdrawn approvals too (#235), once the project has any.
                  recordHref={(submitted.count ?? 0) > 0 ? recordHref : null}
                  record={{ tracks: recordable, trackIds, myComments }}
                  remove={{
                    deliveryId: delivery?.id ?? null,
                    trackTitles: tracks.map((t) => t.title),
                    versionCount: tracks.reduce((n, t) => n + t.versions.length, 0),
                    commentCount: tracks.reduce((n, t) => n + comments(t), 0),
                    activeLinkCount: link ? 1 : 0,
                  }}
                />
                </div>
              </div>
            </div>
            </ExtraFilesProvider>

            {/* A single named like its project has no heading row (#466): its status is on the meta line, Rename in its ⋯. */}
            {track && (album || !singleTitled) && (
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <div className="min-w-0 text-heading font-semibold">
                  <TrackTitle
                    trackId={track.id}
                    title={track.title}
                    heading
                    prefix={
                      album && <span className="mr-2.5 shrink-0 font-mono font-medium text-subtle">{trackNumber(open)}</span>
                    }
                    inputClassName="h-9 text-base font-normal"
                  />
                </div>
                {/* No "Track 2 of 3" (#696): the sheet's highlighted row says where you are. */}
                {album ? (
                  commentsLink && <CommentsLink className="shrink-0 text-sm text-subtle" />
                ) : (
                  <span className="flex flex-col items-end gap-1">
                    {singleStatus && (
                      <span className="flex flex-wrap items-center gap-1.5" data-testid="track-status">
                        {singleStatus}
                      </span>
                    )}
                    {unplayedOf(track)}
                    {withdrawnOf(track)}
                    {commentsLink && <CommentsLink className="text-sm text-subtle" />}
                  </span>
                )}
              </div>
            )}
            {/* A single has no sheet: its delivery line (#103) sits above the player. */}
            {singleNotice}
            {/* A single has no sheet: its change requests and the review notes share one block above the player (#290, mockup C). */}
            {track && !album && (singleRequests.length > 0 || notesShown) && (
              <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
                {singleRequests.length > 0 && (
                  <ChangeRequests
                    projectId={project.id}
                    trackId={track.id}
                    versionNumber={current?.version_number ?? null}
                    requests={singleRequests}
                    open={openOf.get(track.id) ?? 0}
                    resolved={counts.resolved[track.id] ?? 0}
                    approved={statusOf.get(track.id)?.kind === "approved"}
                  />
                )}
                {singleRequests.length > 0 && notesShown && <hr className="border-line" />}
                {notesShown && <ReviewNotes reviews={reviews} total={submitted.count ?? reviews.length} />}
              </div>
            )}

            {!track ? (
              <EmptyProject />
            ) : version && audioUrl ? (
              <VersionCard
                // Another track starts a fresh player and composer.
                key={track.id}
                trackId={track.id}
                versions={track.versions.map((x) => ({ ...x, ...(plays && { played: playedDetail(plays.get(x.id) ?? [], x.duration_ms, everyPlay) }) }))}
                initialVersionId={version.id}
                currentVersionId={current?.id ?? version.id}
                canSetCurrent={true}
                comments={trackComments}
                avatars={avatars}
                commenter={await getCommenter(user)}
                postVariant="secondary"
                between={sheet}
                actions={album ? undefined : <TrackActionsBar projectId={project.id} trackId={track.id} title={track.title} {...actionsFor(track)} rename={singleTitled} />}
                versionDrop={{ target: playerTarget(track.id), edge: <PlayerDropEdge trackId={track.id} /> }}
                startMs={startAt(at)} // `?t=81` opens at 1:21: times in a change request link here (#93)
                nowPlaying={{ title: track.title, artist: project.artist || project.title, album: project.title }}
                tracks={album ? { prev: trackLink(near.prev), next: trackLink(near.next) } : undefined}
              />
            ) : (
              <>
                <NoMixSlot projectId={project.id} trackId={track.id} title={track.title} {...actionsFor(track)} rename={singleTitled} />
                {sheet}
              </>
            )}

            {/* With no track sheet (a single, or no tracks yet), new tracks from a drop land under the player (#329). */}
            {!album && (
              <>
                <NewTracksSlot rows={false} />
                <DropNotices />
              </>
            )}

            {/* Outside the player and the sheet, which remount when the newest version is deleted (#138). */}
            {tracks.map((t) =>
              t.versions.length > 0 ? <ManageVersionsDialog key={t.id} projectId={project.id} trackId={t.id} title={t.title} {...managedVersions(t)} /> : null,
            )}
            </AddTracksProvider>
          </ProjectDrop>
        </ManageVersionsProvider>
      </CommentCountProvider>
      </ProjectPlayer>
    </main>
  );
}
