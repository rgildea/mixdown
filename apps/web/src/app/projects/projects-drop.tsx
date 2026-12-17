"use client";

import { createContext, useContext, useEffect, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DropFeedback, filesLabel, useFileDrop, type FileDrag } from "@/components/file-drop";
import { UploadIcon } from "@/components/upload-icon";
import { buttonClasses, cx } from "@/components/ui";
import { addTracksLabel, projectRowBadge } from "@/lib/drop-rules";
import { useProjectUploads } from "./track-uploads";
import { useNewProject } from "./new-project";

const DragContext = createContext<FileDrag | null>(null);

/** The `data-file-drop` value of a project row (#329). */
const projectTarget = (id: string) => `project:${id}`;

/**
 * The Projects page takes files dropped from the desktop (#328, mockup 328-drop-a): a drop anywhere opens the New project dialog
 * with them (#534); a drop on a project row (#329, 328-drop-a-row) adds the files to that project's upload queue as new tracks
 * at the end (#365: the queue lives in the /projects layout) and opens the project, where they upload in order. At rest, one quiet line under the list says so (hidden where there's no drag and
 * drop, as on a phone). While files are dragged, the page gets an amber edge (grey over a row), the line becomes the
 * "new project" slot (quiet over a row), the row under the pointer takes the edge and says "Add N tracks", and a badge
 * by the pointer says what a drop does. `projects` names the rows for the badge.
 */
export function ProjectsDrop({ projects, children }: { projects: { id: string; title: string }[]; children: ReactNode }) {
  const router = useRouter();
  const uploads = useProjectUploads();
  const newProject = useNewProject();
  const titleOf = new Map(projects.map((p) => [projectTarget(p.id), p]));
  // Names the rows' projects for the header's upload panel (#365).
  useEffect(() => {
    for (const p of projects) uploads?.nameProject(p.id, p.title);
  });
  const drag = useFileDrop({
    enabled: true,
    onDrop: (files, target) => {
      const p = target ? titleOf.get(target) : undefined;
      if (p && uploads) {
        void uploads.addFiles(p.id, files);
        router.push(`/projects/${p.id}`);
        return;
      }
      newProject(files);
    },
  });
  const over = drag?.target ? titleOf.get(drag.target) : undefined;
  const n = drag ? filesLabel(drag.count) : "";
  return (
    <DragContext.Provider value={drag}>
      <DropFeedback
        drag={drag}
        onTarget={over !== undefined}
        badge={over ? projectRowBadge(drag?.count ?? null, over.title) : n ? `New project · ${n}` : "New project"}
      />
      {children}
      {drag && over ? (
        <p data-testid="new-project-slot" className="border-t border-dashed border-line-active px-4 py-3 text-sm text-subtle">
          New project goes here
        </p>
      ) : drag ? (
        <div
          data-testid="new-project-slot"
          className="flex items-center gap-3 rounded-card border-2 border-dashed border-primary bg-accent-surface px-4 py-3"
        >
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-accent-text ring-1 ring-accent-line ring-inset">
            <UploadIcon />
          </span>
          <span className="font-medium">Drop to start a new project{n && ` · ${n}`}</span>
        </div>
      ) : (
        <p className="text-sm text-subtle pointer-coarse:hidden">Drop mixes here to start a project, or on a project to add tracks.</p>
      )}
    </DragContext.Provider>
  );
}

/** Files dragged over this project's row, or null (and always null outside `ProjectsDrop`, as on Archived). */
function useOver(id: string): FileDrag | null {
  const drag = useContext(DragContext);
  return drag?.target === projectTarget(id) ? drag : null;
}

/** A project's row: a drop target on the Projects page, with the amber dashed edge while files are over it. */
export function ProjectDropRow({ id, className, ...props }: { id: string } & ComponentProps<"tr">) {
  const over = useOver(id);
  return (
    <tr
      {...props}
      data-file-drop={projectTarget(id)}
      className={cx(className, over && "bg-accent-surface outline-2 -outline-offset-2 outline-dashed outline-primary")}
    />
  );
}

/**
 * The row's UPDATED cell: its date, or "Add N tracks" while files are dragged over the row (amber for the length of the
 * drag: design-system exception, RG 2026-11-30).
 */
export function ProjectUpdatedCell({ id, children }: { id: string; children: ReactNode }) {
  const over = useOver(id);
  if (!over) return <>{children}</>;
  return (
    <span data-testid="row-drop-label" className={buttonClasses({ variant: "primary", size: "sm", className: "h-8 gap-1.5 px-3 text-xs whitespace-nowrap" })}>
      <UploadIcon />
      {addTracksLabel(over.count)}
    </span>
  );
}
