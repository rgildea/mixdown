"use client";

import { useRouter } from "next/navigation";
import { DropFeedback, filesLabel, handOverFiles, useFileDrop } from "@/components/file-drop";
import { UploadIcon } from "@/components/upload-icon";

/**
 * The Projects page takes files dropped from the desktop (#328, mockup 328-drop-a): a drop anywhere opens New project
 * with them. At rest, one quiet line under the list says so (hidden where there's no drag and drop, as on a phone);
 * while files are dragged, the page gets an amber edge, the line becomes the "new project" slot, and a badge by the
 * pointer says what a drop does. A drop on a project row (add tracks to it) is #329's.
 */
export function ProjectsDrop() {
  const router = useRouter();
  const drag = useFileDrop({
    enabled: true,
    onDrop: (files) => {
      handOverFiles(files);
      router.push("/projects/new");
    },
  });
  const n = drag ? filesLabel(drag.count) : "";
  return (
    <>
      <DropFeedback drag={drag} badge={n ? `New project · ${n}` : "New project"} />
      {drag ? (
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
        <p className="text-sm text-subtle pointer-coarse:hidden">Drop mixes here to start a project.</p>
      )}
    </>
  );
}
