import { MixReview } from "@/components/mix-review";
import type { Commenter, CommentRow } from "@/lib/comment-rules";
import { formatBytes } from "@/lib/upload-rules";
import { formatDuration } from "@/lib/waveform-rules";

type Mix = {
  id: string;
  version_number: number;
  original_filename: string;
  size_bytes: number;
  duration_ms: number | null;
  peaks: number[] | null;
};

/**
 * The mix on the engineer's song page and the client's listen page: name, version, length, the waveform
 * player, and its timestamped comments (#46).
 */
export function MixCard({
  songId,
  mix,
  audioUrl,
  comments,
  commenter,
  postVariant,
}: {
  songId: string;
  mix: Mix;
  audioUrl: string;
  comments: CommentRow[];
  commenter: Commenter;
  postVariant: "primary" | "secondary";
}) {
  return (
    // Keyed by version: a new mix starts a fresh player and composer.
    <MixReview
      key={mix.id}
      header={
        <div className="flex items-baseline justify-between gap-4">
          <p className="truncate font-medium">{mix.original_filename}</p>
          <p className="shrink-0 text-sm text-subtle">
            v{mix.version_number}
            {mix.duration_ms !== null && ` · ${formatDuration(mix.duration_ms)}`} · {formatBytes(mix.size_bytes)}
          </p>
        </div>
      }
      songId={songId}
      mix={mix}
      audioUrl={audioUrl}
      comments={comments}
      commenter={commenter}
      postVariant={postVariant}
    />
  );
}
