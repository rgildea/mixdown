"use client";

import { useSyncExternalStore } from "react";
import { cx } from "@/components/ui";

/** The page's hash without the "#": the entry someone opened from the Stats panel or picked in the contents. */
function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
// Not decoded: entry ids are plain [a-z0-9-] (unit-tested), and a malformed fragment (`#%`) would make
// decodeURIComponent throw during render (Claude review, PR #569).
const readHash = () => window.location.hash.slice(1);

export type ContentsGroup = { id: string; title: string; entries: { id: string; label: string; measure?: string }[] };

/**
 * The help page's contents (#492 mockup B): a sticky rail beside the entries from `lg`, two columns above them on a
 * phone. The entry in the address bar is marked (aria-current), so someone who came from `#true-peak` sees where they are.
 */
export function HelpContents({ groups }: { groups: ContentsGroup[] }) {
  const current = useSyncExternalStore(subscribe, readHash, () => "");
  return (
    <nav aria-labelledby="contents-h" className="flex flex-col gap-4 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
      <h2 id="contents-h" className="font-mono text-[11px] font-normal tracking-[0.08em] text-subtle uppercase">
        Contents
      </h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 lg:grid-cols-1 lg:border-0 lg:py-0">
        {groups.map((g) => (
          <div key={g.id} className="flex flex-col gap-1">
            <span className="font-mono text-[11px] tracking-[0.08em] text-subtle uppercase">{g.title}</span>
            <ul className="flex flex-col gap-1">
              {g.entries.map((e) => (
                <li key={e.id}>
                  <a
                    href={`#${e.id}`}
                    aria-current={current === e.id ? "location" : undefined}
                    className={cx(
                      "text-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus-ring",
                      current === e.id ? "text-accent-text" : "text-muted",
                    )}
                  >
                    {e.label}
                    {e.measure && e.measure !== "average" && (
                      <>
                        {" "}
                        <span className="ml-0.5 font-mono text-xs text-subtle">{e.measure}</span>
                      </>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
