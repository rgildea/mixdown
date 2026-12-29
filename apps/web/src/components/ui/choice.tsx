import { cx } from "./cx";

/** One of a few answers to pick from: a radio in a bordered row, amber when picked. Goes in a `<fieldset>` with a legend. */
export function Choice({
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
