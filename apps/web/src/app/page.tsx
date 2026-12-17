import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { pageTitle } from "@/lib/project-rules";

export const metadata: Metadata = { title: pageTitle("Mix review and approval") };

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="text-display font-semibold">Mixdown</h1>
      <p className="text-muted">
        Hello, universe! Mix review &amp; approval portal: share a mix, get comments pinned to the exact
        moment, approve the final version.
      </p>
      <p className="text-sm text-subtle">
        Week 2: the core loop. Send a client a link; they listen and comment on the waveform; you see
        their comments.
      </p>
      <ButtonLink href="/projects" variant="primary" size="lg" className="w-fit">
        Go to my projects
      </ButtonLink>
    </main>
  );
}
