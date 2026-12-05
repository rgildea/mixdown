import "client-only";
import { Button, ErrorText, Tag } from "@/components/ui";
import { barClass, type PreviewSource } from "@/components/version-upload";
import { useTrackPreview } from "../track-uploads";

/** The current version's preview copy, as the server read it (#455): `missing` when it has none. */
export type PreviewInfo = { versionId: string; versionNumber: number; missing: boolean } & Omit<PreviewSource, "blob">;

// The words in one place: they're being reworded for engineers (no "preview copy" jargon), so keep them easy to change.
const TEXT = {
  uploaded: (n: number) => `v${n} uploaded`,
  waiting: "Waiting to make a preview copy",
  making: (pct: number) => `Making a preview copy… ${pct}%`,
  sending: (pct: number) => `Uploading the preview copy… ${pct}%`,
  why: (n: number) => `v${n} plays now. The copy is for clients on Preview. Keep this tab open.`,
  missing: "Preview copy missing",
  make: "Make it now",
  missingWhy: (n: number) =>
    `The v${n} preview copy wasn't made (the tab may have closed first). Clients on a Preview project can't play v${n} until it is.`,
};

/**
 * The track row's preview copy status (#455, mockup B): after an upload is saved, "vN uploaded" with the copy's progress;
 * for a current version without one, "Preview copy missing" and Make it now, which makes it from the stored audio.
 * Nothing once the copy is in.
 */
export function PreviewStatus({ projectId, trackId, info }: { projectId: string; trackId: string; info: PreviewInfo | null }) {
  const { job: anyJob, make } = useTrackPreview(trackId);
  // A job for another version (one since deleted or replaced) says nothing about this one.
  const job = anyJob && info && anyJob.versionId === info.versionId ? anyJob : null;
  if (!info) return null;
  const n = info.versionNumber;
  if (job && job.phase.name !== "error") {
    const p = job.phase;
    const fraction = p.name === "making" || p.name === "sending" ? p.fraction : 0;
    const pct = Math.floor(fraction * 100);
    return (
      <div className="flex min-w-0 flex-col items-start gap-1" data-testid="preview-status">
        <Tag>{TEXT.uploaded(n)}</Tag>
        <progress aria-label="Preview copy progress" value={fraction} max={1} className={barClass} />
        <p className="text-sm text-muted">{p.name === "waiting" ? TEXT.waiting : p.name === "making" ? TEXT.making(pct) : TEXT.sending(pct)}</p>
        <p className="text-xs text-subtle">{TEXT.why(n)}</p>
      </div>
    );
  }
  if (!info.missing) return null;
  const { versionId, versionNumber, sourceRate, durationMs, channels } = info;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5" data-testid="preview-status">
      <Tag tone="accent">{TEXT.missing}</Tag>
      <Button
        size="sm"
        className="h-8 px-3 text-xs"
        onClick={() => make(projectId, trackId, versionId, versionNumber, { sourceRate, durationMs, channels })}
      >
        {TEXT.make}
      </Button>
      {job?.phase.name === "error" && <ErrorText>{job.phase.message}</ErrorText>}
      <p className="text-xs text-subtle">{TEXT.missingWhy(n)}</p>
    </div>
  );
}
