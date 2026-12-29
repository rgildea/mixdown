"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { Menu, type MenuItem } from "@/components/ui";
import { showPageLine } from "@/components/page-line";
import { ArchiveProjectDialog, type ArchiveProjectHandle } from "./[id]/archive-project";
import { DeleteProjectDialog, type DeleteCounts, type DeleteProjectHandle } from "./[id]/delete-project";
import { EditDetailsDialog, type EditDetailsHandle } from "./[id]/edit-details";
import { ShareDialog, type ShareDetails, type ShareDialogHandle } from "./[id]/share-panel";

/** What a row already knows, enough for Edit details and Archive. */
type RowProject = { id: string; title: string; artist: string | null; clientName: string | null };
type Opens = { edit: (p: RowProject) => void; archive: (p: RowProject) => void; share: (id: string) => void; remove: (id: string) => void };
const RowDialogsContext = createContext<Opens | null>(null);

const menuId = (projectId: string) => `project-actions-${projectId}`;

/**
 * A project's ⋯ menu on its row of the Projects page (#615): the project page's rare actions that make sense from the
 * list, opening the same dialogs, plus Share…. Only inside `ProjectRowDialogs`.
 */
export function ProjectRowMenu({ project, canShare, reviewed }: { project: RowProject; canShare: boolean; reviewed: boolean }) {
  const open = useContext(RowDialogsContext);
  if (!open) throw new Error("ProjectRowMenu needs <ProjectRowDialogs> (the Projects page)");
  const items: MenuItem[] = [
    { label: "Edit details…", onSelect: () => open.edit(project) },
    ...(canShare ? [{ label: "Share…", onSelect: () => open.share(project.id) }] : []),
    ...(reviewed ? [{ label: "Approval record", href: `/projects/${project.id}/record` }] : []),
    { label: "Archive project…", divider: true, onSelect: () => open.archive(project) },
    { label: "Delete project…", danger: true, onSelect: () => open.remove(project.id) },
  ];
  return (
    <div id={menuId(project.id)}>
      <Menu label={`Actions for ${project.title}`} items={items} />
    </div>
  );
}

/**
 * The one set of dialogs the rows' ⋯ menus open (#615), outside the table: a first share moves its row to another group,
 * which would take a dialog inside it away. Edit details and Archive open at once from what the row knows. Share and
 * Delete open once the server has sent their details, asked for in the URL (`?share=<id>`, `?delete=<id>`), so a save
 * re-renders the open dialog with the page (ADR 0022); closing one drops it from the URL. `ids` are the listed projects.
 */
export function ProjectRowDialogs({
  ids,
  share,
  remove,
  children,
}: {
  ids: string[];
  share: ShareDetails | null;
  remove: (DeleteCounts & { projectId: string; title: string }) | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const [picked, setPicked] = useState<RowProject | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const editRef = useRef<EditDetailsHandle>(null);
  const archiveRef = useRef<ArchiveProjectHandle>(null);
  const shareRef = useRef<ShareDialogHandle>(null);
  const deleteRef = useRef<DeleteProjectHandle>(null);
  const shareId = share?.projectId;
  const deleteId = remove?.projectId;
  const pickedGone = picked !== null && !ids.includes(picked.id);

  useEffect(() => {
    if (!shareId) return;
    shareRef.current?.open();
    return () => refocus(shareId);
  }, [shareId]);
  useEffect(() => {
    if (!deleteId) return;
    deleteRef.current?.open();
    return () => refocus(deleteId);
  }, [deleteId]);
  useEffect(() => {
    if (picked && pickedGone) refocus(picked.id);
  }, [picked, pickedGone]);

  /**
   * The browser gives focus back to the ⋯ a dialog came from, but not when its row has moved to another group or gone
   * (archived, deleted): then it's lost, so it goes to the row's new ⋯, else to the list.
   */
  function refocus(id: string) {
    if (document.activeElement !== document.body) return;
    (document.getElementById(menuId(id))?.querySelector("button") ?? listRef.current)?.focus();
  }

  const load = (query: string) =>
    start(() => {
      showPageLine();
      router.replace(`/projects?${query}`, { scroll: false });
    });
  const unload = () => router.replace("/projects", { scroll: false });

  const opens: Opens = {
    edit(p) {
      flushSync(() => setPicked(p)); // the dialog must hold this project before it opens
      editRef.current?.open();
    },
    archive(p) {
      flushSync(() => setPicked(p));
      archiveRef.current?.open();
    },
    share(id) {
      // Asked for again before the last close has left the URL: its dialog is still here.
      if (id === shareId) shareRef.current?.open();
      load(`share=${id}`);
    },
    remove(id) {
      if (id === deleteId) deleteRef.current?.open();
      load(`delete=${id}`);
    },
  };

  return (
    <RowDialogsContext.Provider value={opens}>
      <div ref={listRef} tabIndex={-1} className="flex flex-col gap-3">
        {children}
      </div>
      {picked && (
        <>
          <EditDetailsDialog key={`edit-${picked.id}`} ref={editRef} projectId={picked.id} title={picked.title} artist={picked.artist} clientName={picked.clientName} />
          <ArchiveProjectDialog key={`archive-${picked.id}`} ref={archiveRef} projectId={picked.id} title={picked.title} onClose={() => refocus(picked.id)} />
        </>
      )}
      {share && <ShareDialog key={`share-${share.projectId}`} ref={shareRef} {...share} onClose={unload} />}
      {remove && <DeleteProjectDialog key={`delete-${remove.projectId}`} ref={deleteRef} {...remove} onClose={unload} />}
    </RowDialogsContext.Provider>
  );
}
