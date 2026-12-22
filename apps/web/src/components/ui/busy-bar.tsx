import { cx } from "./cx";

/** How far counted work has got: the one being done now, out of how many ("2 of 3"). */
export type BusyCount = { n: number; of: number };

/**
 * A 4 px progress bar (#812): a real one when the work can count, else an amber segment sweeping across. With reduced
 * motion the sweep is a full-width bar that fades in and out. `label` names it for screen readers.
 */
export function BusyBar({ label, count, className }: { label: string; count?: BusyCount; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      {...(count && { "aria-valuemin": 0, "aria-valuemax": count.of, "aria-valuenow": count.n, "aria-valuetext": `${count.n} of ${count.of}` })}
      className={cx("h-1 w-full overflow-hidden rounded-marker bg-line", className)}
    >
      {count ? (
        <div className="h-full rounded-marker bg-primary transition-[width] duration-200" style={{ width: `${(count.n / count.of) * 100}%` }} />
      ) : (
        <div className="h-full w-[30%] animate-busy-sweep rounded-marker bg-primary motion-reduce:w-full motion-reduce:animate-busy-fade" />
      )}
    </div>
  );
}
