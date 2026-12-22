import "client-only";

import { forwardRef, useId, useImperativeHandle, useRef, useState } from "react";
import { Button, cx } from "@/components/ui";
import type { RenderAsk } from "@/lib/delivery-rules";

/** What the engineer said the file is: the approved version's id to deliver it instead of, `review`, or null (Cancel). */
export type RenderAnswer = { deliversFor: string } | "review" | null;

/** One question: `file` as v`next` of the track `title`, whose current version `approved` is approved. */
export type RenderQuestion = { file: File; next: number; title: string; approved: RenderAsk; delivered: boolean };

/** The two answers, as the choices hold them. */
export type RenderPick = "render" | "review";

export type RenderAskHandle = {
  /** Asks about the file; resolves once the engineer picks Upload or Cancel. */
  ask: (q: RenderQuestion) => Promise<RenderAnswer>;
};

/**
 * A file dropped on an approved track (its row or its player) asks first (#585, flow review #541 finding 1, approved frame
 * studio-upload-asks): "The file to deliver instead of vM" (saved as its delivery render, so it never becomes current
 * and the track stays approved) or "A new mix for review" (current, as any upload). Same choice the question after the
 * upload used to ask, asked before anything changes. Upload vN asks the same inside its own dialog (`RenderChoices`, #769).
 */
export const RenderAskDialog = forwardRef<RenderAskHandle>(
  function RenderAskDialog(_props, ref) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const answer = useRef<((a: RenderAnswer) => void) | null>(null);
    const [asked, setAsked] = useState<RenderQuestion | null>(null);
    const [pick, setPick] = useState<RenderPick>("render");
    const titleId = useId();

    useImperativeHandle(ref, () => ({
      ask(q) {
        answer.current?.(null); // an earlier question left open (it can't be: the dialog is modal) is a Cancel
        setAsked(q);
        setPick("render");
        dialogRef.current?.showModal();
        return new Promise<RenderAnswer>((resolve) => {
          answer.current = resolve;
        });
      },
    }));

    function close(a: RenderAnswer) {
      const resolve = answer.current;
      answer.current = null;
      dialogRef.current?.close();
      resolve?.(a);
    }

    return (
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => {
          // Escape, or the form's own close: whatever is still unanswered is a Cancel.
          const resolve = answer.current;
          answer.current = null;
          resolve?.(null);
        }}
        className="m-auto w-[520px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim"
        data-testid="render-ask"
      >
        {asked && <Question q={asked} pick={pick} setPick={setPick} titleId={titleId} onAnswer={close} />}
      </dialog>
    );
  },
);

function Question({
  q: { file, next: n, title, approved, delivered },
  pick,
  setPick,
  titleId,
  onAnswer,
}: {
  q: RenderQuestion;
  pick: RenderPick;
  setPick: (p: RenderPick) => void;
  titleId: string;
  onAnswer: (a: RenderAnswer) => void;
}) {
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer(pick === "render" ? { deliversFor: approved.versionId } : "review");
      }}
    >
      <h2 id={titleId} className="text-heading font-semibold">
        Upload v{n} of {title}
      </h2>
      <RenderChoices fileName={file.name} approved={approved} delivered={delivered} pick={pick} setPick={setPick} />
      <div className="flex items-center justify-end gap-3">
        <Button onClick={() => onAnswer(null)}>Cancel</Button>
        <Button type="submit" variant="primary">
          Upload v{n}
        </Button>
      </div>
    </form>
  );
}

/** The question itself (#585): who approved what, and the two things the file can be. */
export function RenderChoices({
  fileName,
  approved,
  delivered,
  pick,
  setPick,
}: {
  fileName: string;
  approved: RenderAsk;
  delivered: boolean;
  pick: RenderPick;
  setPick: (p: RenderPick) => void;
}) {
  const name = useId();
  const m = approved.version;
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-sm text-muted">
        {approved.by} approved v{m}
        {delivered ? ", and it's in the delivery" : ""}. What is{" "}
        <span className="inline-block max-w-full font-mono break-all text-foreground">{fileName}?</span>
      </p>
      <fieldset className="flex flex-col gap-2.5">
        <legend className="sr-only">What is this file?</legend>
        <Choice
          name={name}
          checked={pick === "render"}
          onPick={() => setPick("render")}
          title={`The file to deliver instead of v${m}`}
          detail={`A re-render or new tags. It stays out of review; v${m} stays current and approved. ${
            delivered ? "Release again to send it." : `Release files sends it in v${m}'s place.`
          }`}
        />
        <Choice
          name={name}
          checked={pick === "review"}
          onPick={() => setPick("review")}
          title="A new mix for review"
          detail={`It becomes current and ${approved.by} is asked to review it.`}
        />
      </fieldset>
    </div>
  );
}

/** One of the two answers, as the release form's payment choices (a radio in a bordered row, amber when picked). */
function Choice({
  name,
  checked,
  onPick,
  title,
  detail,
}: {
  name: string;
  checked: boolean;
  onPick: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={cx(
        "flex cursor-pointer gap-3 rounded-control border px-3 py-3",
        checked ? "border-accent-line bg-accent-surface" : "border-line-strong hover:border-line-active",
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onPick} className="mt-0.5 size-4 shrink-0 accent-primary" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-sm text-muted">{detail}</span>
      </span>
    </label>
  );
}
