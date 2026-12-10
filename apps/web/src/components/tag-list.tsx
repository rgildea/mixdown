import "client-only";

import { Tag, cx } from "@/components/ui";
import { tagCountLabel, type TagLine } from "@/lib/tag-rules";

// A file's tags at upload (#253, mockup A): the "Title tag" label, the "N tags" toggle and the list it opens. Tag values
// are untrusted file content, rendered as text only.

/** Says a track's title came from its file's title tag. */
export function TitleTagChip() {
  return <Tag className="h-[18px] min-h-[18px] px-1 text-[11px]">Title tag</Tag>;
}

/** "▸ 9 tags": opens and closes a row's tag list in place. */
export function TagDisclosure({ count, open, controls, onToggle }: { count: number; open: boolean; controls: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="inline-flex items-center gap-1 rounded-control text-muted hover:text-foreground"
    >
      <span aria-hidden="true" className="inline-block w-2.5 text-subtle">
        {open ? "▾" : "▸"}
      </span>
      {tagCountLabel(count)}
    </button>
  );
}

/** The tags a file has, values exactly as stored; artwork as its format and size, not used yet (#187). */
export function TagListBox({ id, lines, label, className }: { id?: string; lines: TagLine[]; label: string; className?: string }) {
  return (
    <dl
      id={id}
      aria-label={label}
      className={cx(
        "grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1 rounded-control bg-surface-sunken px-3 py-2.5 text-[13px] leading-[18px] sm:grid-cols-[7rem_1fr]",
        className,
      )}
    >
      {lines.map((l) => (
        <div key={l.label} className="contents">
          <dt className="text-xs leading-[18px] text-subtle">{l.label}</dt>
          <dd className={cx("min-w-0 [overflow-wrap:anywhere]", l.mono && "font-mono text-xs leading-[18px]")}>
            {l.value}
            {l.label === "Artwork" && <span className="text-xs text-subtle"> · not used yet</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
