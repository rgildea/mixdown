"use client";

import { useRef } from "react";
import { Menu, type MenuItem } from "@/components/ui";
import { EditDetailsDialog, type EditDetailsHandle } from "./edit-details";
import { RecordReviewDialog, type RecordReviewHandle, type RecordTrack } from "./record-review";
import { ArchiveProjectDialog, type ArchiveProjectHandle } from "./archive-project";
import { DeleteProjectDialog, type DeleteProjectHandle } from "./delete-project";
import { useOpenExtraFiles } from "./extra-files-dialog";

/**
 * The project page's ⋯ menu for its rare actions (#462, change #1 of the design audit #398), beside Add track: Edit
 * details…, Extra files… (#576: the dialog lives in ExtraFilesProvider, which the page's waiting line opens too),
 * View delivery (while files are released, #933), Approval record (once the project has a review), Record client review… (once a track has a mix), then
 * after a divider Archive project… (until archived; Unarchive is on the banner) and Delete project… in danger text.
 * Each opens the dialog it opened before the menu; the dialogs live here, outside the menu's list.
 */
export function ProjectMenu({
  projectId,
  title,
  artist,
  clientName,
  archived,
  deliveryHref,
  recordHref,
  record,
  remove,
}: {
  projectId: string;
  title: string;
  artist: string | null;
  clientName: string | null;
  archived: boolean;
  /** The Delivery page, while files are released; until then the header's Release files opens it (#933). */
  deliveryHref: string | null;
  /** The approval record's page, once the project has a review (#235). */
  recordHref: string | null;
  /** Record client review…'s tracks (those with a mix) and the member's own comments on them (#178, #292). */
  record: { tracks: RecordTrack[]; trackIds: string[]; myComments: Record<string, number> };
  /** What Delete project… counts (#199), and the active delivery it withdraws first (#934). */
  remove: { deliveryId: string | null; trackTitles: string[]; versionCount: number; commentCount: number; activeLinkCount: number };
}) {
  const editRef = useRef<EditDetailsHandle>(null);
  const recordRef = useRef<RecordReviewHandle>(null);
  const archiveRef = useRef<ArchiveProjectHandle>(null);
  const deleteRef = useRef<DeleteProjectHandle>(null);
  const canRecord = record.tracks.length > 0;
  const openExtraFiles = useOpenExtraFiles();

  const items: MenuItem[] = [
    { label: "Edit details…", onSelect: () => editRef.current?.open() },
    { label: "Extra files…", onSelect: openExtraFiles },
    ...(deliveryHref ? [{ label: "View delivery", href: deliveryHref }] : []),
    ...(recordHref ? [{ label: "Approval record", href: recordHref }] : []),
    ...(canRecord
      ? [{ label: "Record client review…", hint: "A review the client sent by email or call", onSelect: () => recordRef.current?.open() }]
      : []),
    ...(archived ? [] : [{ label: "Archive project…", divider: true, onSelect: () => archiveRef.current?.open() }]),
    { label: "Delete project…", danger: true, onSelect: () => deleteRef.current?.open() },
  ];

  return (
    <>
      <Menu label="Project actions" variant="secondary" items={items} />
      <EditDetailsDialog ref={editRef} projectId={projectId} title={title} artist={artist} clientName={clientName} />
      {canRecord && <RecordReviewDialog ref={recordRef} projectId={projectId} clientName={clientName} {...record} />}
      <ArchiveProjectDialog ref={archiveRef} projectId={projectId} title={title} />
      <DeleteProjectDialog ref={deleteRef} projectId={projectId} title={title} {...remove} />
    </>
  );
}
