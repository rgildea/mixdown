import type { Metadata } from "next";
import Link from "next/link";
import { tagClasses, Wordmark } from "@/components/ui";
import { ThemeSwitch } from "@/components/theme-switch";
import { helpTextParts, STATS_HELP, type HelpEntry } from "@/lib/stats-help";
import { HelpContents } from "./contents";

// What the stats mean (#492, mockup B approved by RG 2026-12-07): every figure in the Stats panel (#190, #505), the
// live meter's readouts (#191) and the states with no figure. Public like /terms: no sign-in, no data, so a client on
// a review link and a signed-out visitor both reach it. The panel links each label to its entry (`#true-peak`, …).
export const metadata: Metadata = { title: "What the stats mean · Mixdown" };

function HelpText({ text }: { text: string }) {
  return helpTextParts(text).map((p, i) =>
    p.kind === "figure" ? (
      <span key={i} className="font-mono text-[13px] text-foreground">
        {p.text}
      </span>
    ) : p.kind === "flag" ? (
      <span key={i} className={tagClasses("danger")}>
        {p.text}
      </span>
    ) : (
      p.text
    ),
  );
}

function Entry({ entry }: { entry: HelpEntry }) {
  return (
    // The entry someone opened from the panel is highlighted (:target) and lands below the top edge.
    <section
      id={entry.id}
      aria-labelledby={`${entry.id}-h`}
      className="relative flex scroll-mt-6 flex-col gap-2.5 border-t border-line py-5 target:-mx-4 target:border-accent-line target:border-l-2 target:border-l-primary target:bg-accent-surface target:pr-4 target:pl-3.5"
    >
      <h3 id={`${entry.id}-h`} className="flex flex-wrap items-baseline gap-2 text-heading font-semibold">
        {entry.flag ? <span className={tagClasses("danger", "h-6 px-2 text-sm")}>{entry.label}</span> : entry.label}
        {entry.measure && <span className="font-mono text-[13px] font-normal text-subtle">{entry.measure}</span>}
        {entry.unit && <span className="ml-auto font-mono text-xs font-normal text-subtle">{entry.unit}</span>}
      </h3>
      <p>
        <HelpText text={entry.gist} />
      </p>
      {entry.rows.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-[11rem_1fr] sm:gap-y-2">
          {entry.rows.map(([heading, text]) => (
            <div key={heading} className="contents">
              <dt className="text-subtle">{heading}</dt>
              <dd className="mb-2 text-muted sm:mb-0">
                <HelpText text={text} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export default function StatsHelpPage() {
  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-7 px-4 py-10 sm:px-6">
      {/* The theme switch (#242 A) beside the mark, as on /terms. */}
      <div className="flex items-center justify-between gap-4 print:hidden">
        <Wordmark href="/" />
        <ThemeSwitch />
      </div>
      <header className="flex max-w-[680px] flex-col gap-2">
        <h1 className="text-title font-semibold">What the stats mean</h1>
        <p className="text-muted">
          Every version in Mixdown has a Stats panel. Its figures are measured once, from the uploaded file. Here is what each
          one means, how it&apos;s measured, and what it can&apos;t tell you.
        </p>
      </header>
      <p className="max-w-[680px] rounded-card border border-line bg-surface px-4 py-3.5 text-sm text-muted">
        <strong className="font-semibold text-foreground">Not an engineer?</strong> These numbers say how loud a file is and how
        close it gets to the top of the scale. They help an engineer check a master; they don&apos;t say whether the music is
        good. If one worries you, ask in a comment.
      </p>

      <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[12.5rem_1fr] lg:gap-12">
        <HelpContents
          groups={STATS_HELP.map((g) => ({
            id: g.id,
            title: g.title,
            entries: g.entries.map((e) => ({ id: e.id, label: e.label, measure: e.measure })),
          }))}
        />
        <div className="flex min-w-0 flex-col gap-7">
          {STATS_HELP.map((g) => (
            <section key={g.id} aria-labelledby={`${g.id}-h`} className="flex flex-col">
              <h2 id={`${g.id}-h`} className="pb-2 font-mono text-xs font-normal tracking-[0.08em] text-subtle uppercase">
                {g.title}
              </h2>
              {g.lede && <p className="pb-3 text-sm text-subtle">{g.lede}</p>}
              {g.entries.map((e) => (
                <Entry key={e.id} entry={e} />
              ))}
            </section>
          ))}
          <footer className="flex flex-col gap-1.5 border-t border-line pt-4 text-sm text-subtle">
            <p>
              Figures are measured in the browser that uploaded the file, from the file itself, and stored with the version.
              Labels here match the Stats panel&apos;s word for word.
            </p>
            <p>
              <Link href="/terms" className="text-muted underline decoration-line-active underline-offset-[3px] hover:text-foreground">
                Terms and privacy
              </Link>
            </p>
          </footer>
        </div>
      </div>
    </main>
  );
}
