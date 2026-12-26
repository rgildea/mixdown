import "client-only";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "@/components/ui";
import { localDate, localTime } from "@/components/local-date";
import { pickerOrder, sharedDayIds, showsFileName } from "@/lib/version-rules";

export type VersionOption = {
  id: string;
  version_number: number;
  position: number;
  created_at: string;
  /** What everyone sees (#131). */
  name: string;
  /** The studio only: the file as uploaded, small and in mono. Left out of the client's page. */
  original_filename?: string;
  /** The studio only (#103): a delivery render, tagged "Delivery render" where it isn't current. */
  delivers_for_version_id?: string | null;
  /** The studio only (#454): who played it, "Partly played by J.M., not by a guest". Left out until the project is shared. */
  played?: string;
};

/**
 * The design system's VersionSwitcher, a dropdown (#142, variant B): a trigger showing the selected version
 * (`v3 Vocal up 1 dB`, the number in mono `accent-text`, then the version's name, #131) that opens a custom listbox of
 * every version in the saved order (#248), each with its number, name and upload date (and time, when another version
 * shares the day, #700); the studio also sees the file name, small in mono, where it differs from the name (#700), and who played it (#454). The selected one carries a check; the keyboard
 * highlight is the `accent-surface` tint. Keyboard: ↓/↑ (or Enter/Space, as a button) open it, ↑↓/Home/End move,
 * Enter/Space pick, Esc closes; focus goes back to the trigger. Many versions scroll inside the menu. The track's
 * current version (#90) carries a "Current" tag, in the trigger and in the list. The studio gets "Manage versions…"
 * under the list (#138).
 */
export function VersionSwitcher({
  versions,
  value,
  currentId,
  onChange,
  onManage,
}: {
  versions: readonly VersionOption[];
  value: string;
  /** The track's current version (#90), tagged "Current". */
  currentId: string;
  onChange: (id: string) => void;
  /** The studio's "Manage versions…" at the bottom of the menu (#138); clients don't get it. */
  onManage?: () => void;
}) {
  const ordered = pickerOrder(versions);
  // The list renders only once opened, in the browser, so the viewer's own time zone is known here.
  const timed = sharedDayIds(ordered, localDate);
  const selected = ordered.find((v) => v.id === value) ?? ordered[0];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const optionId = (versionId: string) => `${id}-${versionId}`;

  function openMenu() {
    setActive(value);
    setOpen(true);
  }

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  function pick(versionId: string) {
    close(true);
    if (versionId !== value) onChange(versionId);
  }

  // Focus the list when it opens (so the keys work after a click too), and close on a press outside.
  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Keep the highlighted option in view in a long list.
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function onTriggerKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openMenu();
    }
  }

  function onListKeyDown(e: KeyboardEvent) {
    const i = ordered.findIndex((v) => v.id === active);
    const last = ordered.length - 1;
    const to =
      e.key === "ArrowDown" ? Math.min(last, i + 1)
      : e.key === "ArrowUp" ? Math.max(0, i - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (to !== null) {
      e.preventDefault();
      setActive(ordered[to].id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    // On a phone it spans the player's top row (mockup 105-b): the name gets the room, and never pokes out at 320 px.
    <div ref={rootRef} className="relative w-fit max-sm:w-full">
      {/* Outside the button, so a name built from it plus the button's content says "Mix version:" once. */}
      <span id={`${id}-label`} className="sr-only">
        Mix version:
      </span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        id={`${id}-trigger`}
        // Named by a hidden "Mix version:" plus what it shows, so the date and Current tag are read out too.
        aria-labelledby={`${id}-label ${id}-trigger`}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={cx(
          "inline-flex h-control cursor-pointer items-center gap-2 rounded-control bg-surface pr-2.5 pl-3 text-sm whitespace-nowrap max-sm:flex max-sm:w-full text-foreground ring-1 transition-colors duration-[120ms] ring-inset hover:bg-surface-raised hover:ring-line-active",
          open ? "bg-surface-raised ring-line-active" : "ring-line-strong",
        )}
      >
        <span className="font-mono font-medium text-accent-text">v{selected.version_number}</span>
        {/* On a phone the name takes what's left and asks for no room of its own, so the picker never shrinks under its
            number, tag and chevron beside the A/B button (#651). */}
        <span className="max-w-[16rem] min-w-0 truncate max-sm:w-0 max-sm:max-w-none max-sm:flex-1">{selected.name}</span>
        {selected.id === currentId ? <CurrentTag /> : selected.delivers_for_version_id && <RenderTag />}
        <Chevron />
      </button>
      {open && (
        <div className="absolute top-[calc(100%+6px)] left-0 z-20 w-[min(26rem,calc(100vw-3rem))] rounded-card bg-surface-raised p-1 shadow-popover ring-1 ring-line-strong">
          <p id={`${id}-head`} className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-subtle">
            {ordered.length} versions
          </p>
          <ul
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            tabIndex={-1}
            aria-label="Mix version"
            aria-activedescendant={optionId(active)}
            onKeyDown={onListKeyDown}
            // Focus leaving the list any other way (a screen reader's cursor, a script) closes it too.
            onBlur={(e) => {
              if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
            }}
            className="max-h-80 overflow-y-auto"
          >
            {ordered.map((v) => {
              const on = v.id === value;
              const file = showsFileName(v.original_filename, v.name, v.version_number) ? v.original_filename : undefined;
              const when = timed.has(v.id) ? `${localDate(v.created_at)} ${localTime(v.created_at)}` : localDate(v.created_at);
              return (
                <li
                  key={v.id}
                  id={optionId(v.id)}
                  role="option"
                  aria-selected={on}
                  aria-label={[
                    `v${v.version_number}${v.id === currentId ? " (current)" : ""}`,
                    v.name,
                    file,
                    when,
                    v.played,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  onPointerEnter={() => setActive(v.id)}
                  onClick={() => pick(v.id)}
                  className={cx(
                    "flex cursor-pointer flex-wrap items-start gap-x-2 rounded-control px-2.5 py-[7px] text-sm",
                    v.id === active && "bg-accent-surface ring-1 ring-accent-line ring-inset",
                  )}
                >
                  <span className="flex h-5 w-4 shrink-0 items-center text-accent-text">{on && <Check />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className={cx("shrink-0 font-mono font-medium", on && "text-accent-text")}>v{v.version_number}</span>
                      <span className="min-w-0 truncate">{v.name}</span>
                    </span>
                    {file && (
                      <span className="block truncate pl-[calc(2ch+0.375rem)] font-mono text-xs text-subtle">{file}</span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-subtle">
                    {v.id === currentId ? <CurrentTag /> : v.delivers_for_version_id && <RenderTag />}
                    <time dateTime={v.created_at}>{when}</time>
                  </span>
                  {/* Under the name (its 1rem check and 0.5rem gap in), across the whole row. */}
                  {v.played && <span className="basis-full pl-6 text-xs text-subtle">{v.played}</span>}
                </li>
              );
            })}
          </ul>
          {onManage && (
            <div className="mt-1 border-t border-line pt-1">
              <button
                type="button"
                // Keep focus in the list. Safari doesn't focus a pressed button, so focus would go to the body, the
                // list's blur would close the menu, and this button would be gone before its click (phones, #280).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  close(false);
                  onManage();
                }}
                className="w-full cursor-pointer rounded-control px-2.5 py-[7px] text-left text-sm text-muted hover:bg-surface hover:text-foreground"
              >
                Manage versions…
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The amber "Current" tag on a track's current version (#90): the accent badge look. */
export function CurrentTag() {
  return (
    <span className="shrink-0 rounded-control bg-accent-surface px-1.5 py-px text-xs font-medium leading-4 text-accent-text ring-1 ring-accent-line ring-inset">
      Current
    </span>
  );
}

/** "Delivery render" (#103): a version that stands in for an approved one at release, and isn't what clients review. */
function RenderTag() {
  return (
    <span className="shrink-0 rounded-control bg-accent-surface px-1.5 py-px text-xs font-medium leading-4 text-accent-text ring-1 ring-accent-line ring-inset">
      Delivery render
    </span>
  );
}

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-subtle max-sm:ml-auto">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function Check() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}
