"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorText } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { clientLinkPhrase } from "@/lib/project-rules";

/**
 * Archive and unarchive a project (#136, approved mockup; ADR 0016). Engineer-side only: it leaves the Projects list
 * and nothing else changes. No confirm, since Unarchive undoes it. A fetch to PUT /api/projects/:id/archive (#72); the
 * server decides who may.
 */
function useArchive(projectId: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function set(archived: boolean) {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const res = await fetch(`/api/projects/${projectId}/archive`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archived }),
        });
        const r = (await res.json()) as { ok: true } | { ok: false; error: string };
        if (!r.ok) return setError(r.error);
        router.refresh();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }
  return { set, pending, error };
}

/** The row above "Delete this project": Archive, or Unarchive once archived. */
export function ArchiveProject({ projectId, archived }: { projectId: string; archived: boolean }) {
  const { set, pending, error } = useArchive(projectId);
  return (
    <Card aria-label={archived ? "This project is archived" : "Archive this project"}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium">{archived ? "This project is archived" : "Archive this project"}</h2>
          <p className="text-sm text-subtle">
            {archived
              ? "Unarchive to bring it back to your Projects list."
              : "Hides it from your Projects list. Your client’s link, comments and reviews keep working."}
          </p>
        </div>
        <Button onClick={() => set(!archived)} disabled={pending}>
          {archived ? (pending ? "Unarchiving…" : "Unarchive") : pending ? "Archiving…" : "Archive"}
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}

/** The banner at the top of an archived project's page. */
export function ArchivedBanner({
  projectId,
  archivedAt,
  clientName,
}: {
  projectId: string;
  archivedAt: string;
  clientName: string | null;
}) {
  const { set, pending, error } = useArchive(projectId);
  return (
    <section aria-label="Archived" className="flex flex-col gap-2 rounded-card border border-line-strong bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-subtle">
          <strong className="font-medium text-foreground">
            Archived <LocalDate iso={archivedAt} />.
          </strong>{" "}
          Hidden from your Projects list. {clientLinkPhrase(clientName)} still works.
        </p>
        <Button size="sm" onClick={() => set(false)} disabled={pending}>
          {pending ? "Unarchiving…" : "Unarchive"}
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}

/** Unarchive from the Archived projects list. */
export function UnarchiveButton({ projectId, title }: { projectId: string; title: string }) {
  const { set, pending, error } = useArchive(projectId);
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" aria-label={`Unarchive ${title}`} onClick={() => set(false)} disabled={pending}>
        {pending ? "Unarchiving…" : "Unarchive"}
      </Button>
      {error && <ErrorText>{error}</ErrorText>}
    </span>
  );
}
