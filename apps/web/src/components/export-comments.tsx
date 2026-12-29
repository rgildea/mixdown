import "client-only";
import { useId, useRef, useState } from "react";
import { Button, Choice, Dialog, Field, Input, type DialogHandle } from "@/components/ui";
import { DialogActions } from "@/components/add-files";
import type { CommentRow } from "@/lib/comment-rules";
import {
  commentText,
  markerNote,
  midiFile,
  parseStart,
  parseTempo,
  reaperCsv,
  toMarkers,
  type ExportFormat,
  type ExportGroup,
} from "@/lib/marker-rules";

const FORMATS: { format: ExportFormat; title: string; detail: string }[] = [
  { format: "midi", title: "MIDI file with markers", detail: "Most DAWs put them on the timeline." },
  { format: "text", title: "Plain text", detail: "Every comment and reply, in a list that opens anywhere." },
  { format: "csv", title: "CSV for REAPER", detail: "Import it in the Region/Marker Manager, with the ruler in minutes and seconds." },
];

/**
 * Export… in the studio's Comments card (#430) and its dialog: the comments on show, as a MIDI file with markers, plain
 * text or REAPER's CSV. The file is made in the browser. What was typed stays for the next export.
 */
export function ExportComments({
  title,
  groups,
  replies,
  tagVersion,
}: {
  /** The track's title. */
  title: string;
  /** The comments on show, by version. */
  groups: readonly ExportGroup[];
  replies: ReadonlyMap<string, readonly CommentRow[]>;
  /** The list spans versions: each marker's name says which. */
  tagVersion: boolean;
}) {
  const dialogRef = useRef<DialogHandle>(null);
  const tempoRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const [format, setFormat] = useState<ExportFormat>("midi");
  const [tempo, setTempo] = useState("");
  const [start, setStart] = useState("0:00");
  const [errors, setErrors] = useState<{ tempo?: string; start?: string }>({});
  const nothing = format !== "text" && toMarkers(groups, 0, false).length === 0;

  function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const bpm = parseTempo(tempo);
    const startMs = parseStart(start);
    const wrong = {
      tempo: format === "midi" && bpm === null ? "Enter the session's tempo, from 20 to 300 BPM." : undefined,
      start: startMs === null ? "Enter a time under 6 hours, like 0:04 or 1:02.5." : undefined,
    };
    setErrors(wrong);
    if (wrong.tempo) return tempoRef.current?.focus();
    if (startMs === null) return startRef.current?.focus();
    const name = `${title}${tagVersion ? "" : ` v${groups[0].version.version_number}`} comments`;
    if (format === "text") save(`${name}.txt`, commentText(title, groups, replies, startMs), "text/plain");
    else {
      const markers = toMarkers(groups, startMs, tagVersion);
      if (format === "csv") save(`${name}.csv`, reaperCsv(markers), "text/csv");
      else save(`${name}.mid`, midiFile(markers, bpm!), "audio/midi"); // no tempo was refused above
    }
    dialogRef.current?.close();
  }

  return (
    <>
      <Button variant="subtle-link" size="sm" onClick={() => dialogRef.current?.showModal()}>
        Export…
      </Button>
      <Dialog ref={dialogRef} aria-labelledby={`${id}-title`} onClose={() => setErrors({})} className="w-[520px]">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <h2 id={`${id}-title`} className="text-heading font-semibold">
            Export comments
          </h2>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="sr-only">Format</legend>
            {FORMATS.map((f) => (
              <Choice
                key={f.format}
                name={`${id}-format`}
                checked={format === f.format}
                onPick={() => setFormat(f.format)}
                title={f.title}
                detail={f.detail}
              />
            ))}
          </fieldset>
          {format !== "text" && <p className="text-sm text-muted">{markerNote(groups, replies)}</p>}
          {format === "midi" && (
            <Field
              label="Session tempo (BPM)"
              htmlFor={`${id}-tempo`}
              hintId={`${id}-tempo-hint`}
              hint="Markers in a MIDI file need one steady tempo. If the tempo changes along the way, they drift: use plain text."
              error={errors.tempo}
            >
              <Input
                ref={tempoRef}
                id={`${id}-tempo`}
                inputMode="decimal"
                autoComplete="off"
                required
                value={tempo}
                onChange={(e) => {
                  setTempo(e.target.value);
                  setErrors((all) => ({ ...all, tempo: undefined }));
                }}
                aria-invalid={errors.tempo ? true : undefined}
                aria-describedby={`${id}-tempo-hint`}
                className="w-32 font-mono"
              />
            </Field>
          )}
          <Field
            label="Mix starts at"
            htmlFor={`${id}-start`}
            hintId={`${id}-start-hint`}
            hint="Minutes and seconds from the start of the session."
            error={errors.start}
          >
            <Input
              ref={startRef}
              id={`${id}-start`}
              autoComplete="off"
              required
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setErrors((all) => ({ ...all, start: undefined }));
              }}
              aria-invalid={errors.start ? true : undefined}
              aria-describedby={`${id}-start-hint`}
              className="w-32 font-mono"
            />
          </Field>
          <DialogActions>
            <Button onClick={() => dialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={nothing}>
              Export
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}

/** Saves a file made in the browser, as a download. */
function save(name: string, content: string | Uint8Array<ArrayBuffer>, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Safari starts reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
