import type { Avatar } from "@/lib/avatar-rules";
import { VersionReview, type Version, type VersionDrop } from "@/components/version-review";
import type { Commenter, CommentRow } from "@/lib/comment-rules";
import { latestVersion } from "@/lib/version-rules";
import type { NewMix } from "@/lib/new-mix-rules";
import { matchGains } from "@/lib/loudness-rules";
import type { TrackLink } from "@/components/transport";

/**
 * The mix on the studio's project page (#246) and the client's project view (#20): the version picker (2+ versions, #87),
 * name, version, length, "Make current" for the studio (#90), the Match loudness switch (#91), the waveform player, and its timestamped comments (#46).
 */
export function VersionCard({
  trackId,
  versions,
  initialVersionId,
  currentVersionId,
  canSetCurrent,
  comments,
  avatars,
  commenter,
  postVariant,
  commentsOff,
  previewUntilPaid = false,
  between,
  verdict,
  newMix,
  actions,
  versionDrop,
  startMs,
  nowPlaying,
  tracks,
  downloads,
  studio,
  signIn,
}: {
  trackId: string;
  versions: Version[];
  initialVersionId: string;
  currentVersionId: string;
  canSetCurrent: boolean;
  comments: Record<string, CommentRow[]>;
  /** Every commenter's letters and colour in the project (#741). */
  avatars: Record<string, Avatar>;
  commenter: Commenter;
  postVariant: "primary" | "secondary";
  /** The client's link has comments and reviews off (#230, #639): no composer, and their own comments are read only. */
  commentsOff?: boolean;
  /** The client's Preview line says the files wait on payment, not on a release (#583): released, Require payment unpaid. */
  previewUntilPaid?: boolean;
  /** Rendered between the player and the comments (the client's track sheet, #20). */
  between?: React.ReactNode;
  /** The client's verdict on the open track, under the transport (#624). */
  verdict?: React.ReactNode;
  /** The open track's new mix for a returning client (#927): the comments the studio answered lead the list. */
  newMix?: NewMix;
  /** Studio only: a single's Upload and ⋯ menu in the player (#246). */
  actions?: React.ReactNode;
  /** Studio only (#769): the player takes a dropped file as the track's next version. */
  versionDrop?: VersionDrop;
  /** Start the playhead here (`?t=`). */
  startMs?: number | null;
  /** The lock screen's names (#105): the track's title, the project's artist (or title), the project. */
  nowPlaying: { title: string; artist: string; album: string };
  /** An album's Previous / Next track (#105); left out on a single. */
  tracks?: { prev: TrackLink | null; next: TrackLink | null };
  /** The client's page (#427): Download of the current version offered (Open, or a released free file). */
  downloads?: boolean;
  /** The studio's name, for the client's Preview line (#427). */
  studio?: string | null;
  /** The client's page (#1008): the way into an account at the name field. */
  signIn?: { guest: boolean; captchaKey: string | null };
}) {
  // Loudness matching (#91, #310): computed here on the server from every version's numbers. Clients get the same
  // panel as the studio (target, each version's LUFS-I, true peak, gain and reason), so they get the numbers too. Since
  // #190 the ceiling is on true peak; a version uploaded before #190 has none, and its sample peak stands in.
  const { gains, match, unmeasured, silent } = matchGains(
    versions.map((v) => ({
      id: v.id,
      version_number: v.version_number,
      integrated_lufs: v.integrated_lufs ?? null,
      sample_peak_dbfs: v.sample_peak_dbfs ?? null,
      true_peak_dbtp: v.true_peak_dbtp ?? null,
    })),
  );
  return (
    // Keyed by the latest version: a new upload starts a fresh player and composer on it. Switching between
    // existing versions keeps the player (#87).
    <VersionReview
      key={latestVersion(versions)?.id}
      trackId={trackId}
      // Only what the player shows: object keys stay on the server.
      versions={versions.map((v) => ({
        id: v.id,
        version_number: v.version_number,
        position: v.position,
        name: v.name,
        // The file name is the studio's (#131); the client's page doesn't get it.
        ...(canSetCurrent && { original_filename: v.original_filename }),
        // A delivery render (#103) is the studio's business too.
        ...(canSetCurrent && { delivers_for_version_id: v.delivers_for_version_id ?? null }),
        // What clients played of it (#454).
        ...(canSetCurrent && { played: v.played }),
        size_bytes: v.size_bytes,
        duration_ms: v.duration_ms,
        peaks: v.peaks,
        loudness: v.loudness,
        // Measured at upload (#114, #190): the Stats panel and the match panel, the same for the studio and clients.
        integrated_lufs: v.integrated_lufs ?? null,
        sample_peak_dbfs: v.sample_peak_dbfs ?? null,
        short_term_max_lufs: v.short_term_max_lufs ?? null,
        loudness_range_lu: v.loudness_range_lu ?? null,
        true_peak_dbtp: v.true_peak_dbtp ?? null,
        dr: v.dr ?? null,
        // What's playing (#227): the tag. The clip count is the studio's (the client sees the tag only).
        mime_type: v.mime_type,
        playback_kind: v.playback_kind ?? null,
        source_sample_format: v.source_sample_format ?? null,
        source_bits: v.source_bits ?? null,
        // The file's own format (#505): the Stats panel's FILE group, the same for the studio and clients.
        sample_rate: v.sample_rate ?? null,
        channels: v.channels ?? null,
        bit_rate_kbps: v.bit_rate_kbps ?? null,
        ...(canSetCurrent && { playback_clipped_samples: v.playback_clipped_samples ?? null }),
        created_at: v.created_at,
        gain_db: gains?.[v.id] ?? null,
        // A client on a Preview project (#427): the tag and the line say it's the preview.
        ...(v.client_preview && { client_preview: true }),
      }))}
      // Studio only: which versions keep matching off. Needs 2+ versions to matter.
      unmeasured={canSetCurrent && versions.length > 1 ? { unmeasured, silent } : undefined}
      match={match}
      initialVersionId={initialVersionId}
      currentVersionId={currentVersionId}
      canSetCurrent={canSetCurrent}
      comments={comments}
      avatars={avatars}
      commenter={commenter}
      postVariant={postVariant}
      commentsOff={commentsOff}
      previewUntilPaid={previewUntilPaid}
      between={between}
      verdict={verdict}
      newMix={newMix}
      actions={actions}
      versionDrop={versionDrop}
      startMs={startMs}
      nowPlaying={nowPlaying}
      tracks={tracks}
      downloads={downloads}
      studio={studio}
      signIn={signIn}
    />
  );
}
