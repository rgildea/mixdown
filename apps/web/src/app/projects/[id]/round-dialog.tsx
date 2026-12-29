import "client-only";

import { useId, useState } from "react";
import { Button, ErrorText } from "@/components/ui";
import { DialogActions, FilesDialog } from "@/components/add-files";
import { LeftOutNote, rowTitle, type FileListRow, type LeftOut } from "@/components/track-file-list";
import { trackNumber } from "@/lib/project-rules";
import { formatBytes } from "@/lib/upload-rules";
import { matchedLine, targetLabel, targetProblem, type Match } from "@/lib/match-rules";
import type { DropTrack } from "./project-drop";
import { RenderChoices, type RenderPick } from "./render-ask";

/** Dropped files of which at least one matches a track: the checked rows in file-name order, and each one's match. */
export type Round = { rows: FileListRow[]; matches: Match[]; leftOut: LeftOut[] };

/** A track a file can go to: the version it would become, and whether another file is still going up to it. */
export type RoundTrack = DropTrack & { next: number; busy: boolean };

/** Where each file goes: a track's next version (`deliversFor`: #585's answer), or a new track. */
export type RoundPlan = { versions: { track: RoundTrack; file: File; deliversFor?: string }[]; newTracks: { title: string; file: File }[] };

type Props = {
  tracks: RoundTrack[];
  onClose: () => void;
  /** "New tracks": every file becomes one, as a drop with no match does. */
  onNewTracks: () => void;
  onUpload: (plan: RoundPlan) => void;
};

/**
 * A round of mixes dropped on the project page (#336): asks "new versions or new tracks?", then shows where each file
 * goes ("v3 of Headlights" or "New track"), which can be changed, before anything uploads. Nothing is guessed: a file with
 * no matching track, or several, starts as a new track and says so, and two files can't go to one track. A file for
 * an approved track asks what it is (#585), as its Upload does. Held by `ProjectDrop`.
 */
export function RoundDialog({ opening, round, ...props }: { /** Counts drops: each starts afresh. */ opening: number; round: Round | null } & Props) {
  const [planned, setPlanned] = useState(0); // the opening whose plan is showing
  const plan = planned === opening;
  const one = round?.rows.length === 1;
  const title = plan ? "Where each file goes" : one ? "New version or new track?" : "New versions or new tracks?";
  return (
    <FilesDialog open={round !== null} title={title} busy={false} onClose={props.onClose}>
      {round && (plan ? <PlanForm key={opening} round={round} {...props} /> : <Ask round={round} {...props} onVersions={() => setPlanned(opening)} />)}
    </FilesDialog>
  );
}

function Ask({ round, onClose, onNewTracks, onVersions }: { round: Round; onVersions: () => void } & Props) {
  const one = round.rows.length === 1;
  return (
    <>
      <p className="text-sm text-muted">
        {matchedLine(round.matches)} {one ? "As a new version, you" : "As new versions, you"} check where {one ? "it goes" : "each file goes"} before anything uploads.
      </p>
      <LeftOutNote leftOut={round.leftOut} />
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={onNewTracks}>{one ? "New track" : "New tracks"}</Button>
        <Button variant="primary" onClick={onVersions}>
          {one ? "New version" : "New versions"}
        </Button>
      </DialogActions>
    </>
  );
}

const NEW_TRACK = "";

function PlanForm({ round: { rows, matches, leftOut }, tracks, onClose, onUpload }: { round: Round } & Props) {
  const id = useId();
  const [targets, setTargets] = useState(() => matches.map((m) => (m.kind === "one" ? m.trackId : NEW_TRACK)));
  const [answers, setAnswers] = useState<Record<string, RenderPick>>({});
  const titles = tracks.map((t) => t.title);
  // By the page's latest tracks: a track deleted meanwhile is gone from the choices, so its file is a new track.
  const plan = rows.map((row, i) => {
    const track = tracks.find((t) => t.id === targets[i]) ?? null;
    const files = targets.filter((t) => t === targets[i]).length;
    return { row, match: matches[i], track, answer: answers[row.key] ?? "render", problem: track && targetProblem({ title: track.title, files, busy: track.busy }) };
  });
  const blocked = plan.some((p) => p.problem !== null);
  const n = rows.length;

  function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (blocked) return;
    onUpload({
      versions: plan.flatMap(({ row, track, answer }) =>
        track ? [{ track, file: row.file, deliversFor: track.renderAsk && answer === "render" ? track.renderAsk.versionId : undefined }] : [],
      ),
      newTracks: plan.flatMap(({ row, track }) => (track ? [] : [{ title: rowTitle(row), file: row.file }])),
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <ul aria-label="Files" className="flex flex-col rounded-card border border-line bg-surface">
        {plan.map(({ row, match, track, answer, problem }, i) => (
          <li key={row.key} aria-label={row.name} className="flex flex-col gap-2 border-t border-line px-4 py-3 first:border-t-0">
            <div className="flex items-center gap-x-4 gap-y-2 max-sm:flex-col max-sm:items-stretch">
              <label htmlFor={`${id}-${i}`} className="min-w-0 flex-1 truncate font-mono text-sm">
                {row.name}
              </label>
              <select
                id={`${id}-${i}`}
                autoFocus={i === 0} // the question's buttons went with it
                value={track?.id ?? NEW_TRACK}
                aria-describedby={`${id}-${i}-note`}
                onChange={(e) => {
                  const to = e.target.value;
                  setTargets((all) => all.map((t, j) => (j === i ? to : t)));
                }}
                className="h-control max-w-full cursor-pointer truncate rounded-control border border-line-active bg-surface px-3 text-sm text-foreground hover:border-subtle focus-visible:border-focus-ring focus-visible:outline-offset-0 sm:w-64"
              >
                <option value={NEW_TRACK}>New track</option>
                {tracks.map((t, j) => (
                  <option key={t.id} value={t.id}>
                    {targetLabel({ title: t.title, number: trackNumber(j), next: t.next }, titles)}
                  </option>
                ))}
              </select>
            </div>
            <div id={`${id}-${i}-note`} className="flex flex-col gap-1 text-xs text-subtle">
              <p>
                {formatBytes(row.size)}
                {row.details && ` · ${row.details}`}
                {!track && ` · Added at the end as "${rowTitle(row)}"`}
              </p>
              {!track && match.kind === "several" && (
                <p className="text-sm text-muted">{match.count} tracks match. Pick one if this is its next version.</p>
              )}
              {row.note && <p className="text-muted">{row.note}</p>}
            </div>
            {problem && <ErrorText>{problem}</ErrorText>}
            {track?.renderAsk && (
              <RenderChoices
                fileName={row.name}
                approved={track.renderAsk}
                delivered={track.delivered ?? false}
                pick={answer}
                setPick={(pick) => setAnswers((all) => ({ ...all, [row.key]: pick }))}
              />
            )}
          </li>
        ))}
      </ul>
      <LeftOutNote leftOut={leftOut} />
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={blocked}>
          {n === 1 ? "Upload 1 file" : `Upload ${n} files`}
        </Button>
      </DialogActions>
    </form>
  );
}
