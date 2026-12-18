import { cx } from "@/components/ui";
import { splitFileName } from "@/lib/version-rules";

/**
 * A file name in mono, cut in the middle (#405; the client's Files card since #701 C8): when the line is too narrow its
 * start is cut with an ellipsis, so its last characters (what tells two files apart, and the extension) always show.
 * The whole name is its tooltip; a screen reader reads it whole.
 */
export function FileName({ name, className, ...rest }: { name: string; className?: string; "data-testid"?: string }) {
  const { start, end } = splitFileName(name);
  return (
    <span className={cx("flex min-w-0 font-mono", className)} title={name} {...rest}>
      {start && <span className="truncate">{start}</span>}
      <span className="shrink-0 whitespace-pre" data-testid="file-name-end">
        {end}
      </span>
    </span>
  );
}
