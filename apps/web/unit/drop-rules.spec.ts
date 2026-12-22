// Dropping files on a project page or a Projects-page row (#329): what each target says during a drag. E2E
// (drop-on-project.spec.ts) drops files on each target; these cover the labels' edge cases.
import { expect, test } from "@playwright/test";
import {
  addTracksLabel,
  cancelledNotice,
  dropBadge,
  leavesUploads,
  newTracksLabel,
  pendingLine,
  playerTarget,
  projectRowBadge,
  refusedMessage,
  rowDropState,
  rowTarget,
  targetTrackId,
} from "../src/lib/drop-rules";

test("one file over a track row is its next version", () => {
  expect(rowDropState({ count: 1, busy: false, nextVersion: 3 })).toEqual({ kind: "over", label: "Drop for v3", next: 3 });
  expect(rowDropState({ count: 1, busy: false, nextVersion: 1 })).toEqual({ kind: "over", label: "Drop for v1", next: 1 });
});

test("several files over a row are refused before the drop when the browser gives the count", () => {
  expect(rowDropState({ count: 2, busy: false, nextVersion: 3 })).toEqual({ kind: "refused", label: "One file per version", reason: "several" });
  // Count unknown (Safari): the row looks like it takes the drop; the refusal comes on drop.
  expect(rowDropState({ count: null, busy: false, nextVersion: 3 })).toEqual({ kind: "over", label: "Drop for v3", next: 3 });
});

test("a row that's already uploading refuses any drop, whatever the count", () => {
  expect(rowDropState({ count: 1, busy: true, nextVersion: 3 })).toEqual({ kind: "refused", label: "Uploading", reason: "busy" });
  expect(rowDropState({ count: 3, busy: true, nextVersion: 3 }).kind).toBe("refused");
  expect(rowDropState({ count: null, busy: true, nextVersion: 3 }).kind).toBe("refused");
});

test("new tracks are counted, singular for one, and unnamed when the count isn't known", () => {
  expect(newTracksLabel(3)).toBe("3 new tracks");
  expect(newTracksLabel(1)).toBe("1 new track");
  expect(newTracksLabel(null)).toBe("new tracks");
});

test("the badge names what a drop does", () => {
  expect(dropBadge(3, null)).toBe("3 new tracks");
  expect(dropBadge(1, null)).toBe("1 new track");
  expect(dropBadge(null, null)).toBe("New tracks");
  const over = rowDropState({ count: 1, busy: false, nextVersion: 3 });
  expect(dropBadge(1, { title: "Overpass", state: over })).toBe("v3 of Overpass");
  const several = rowDropState({ count: 2, busy: false, nextVersion: 3 });
  expect(dropBadge(2, { title: "Overpass", state: several })).toBe("One file per version");
  const busy = rowDropState({ count: 1, busy: true, nextVersion: 3 });
  expect(dropBadge(1, { title: "Overpass", state: busy })).toBe("Overpass is uploading");
});

test("the refusal on drop names the track and the count", () => {
  expect(refusedMessage("Long way round", 2)).toBe(
    "One file per version. Drop a single file on Long way round, or drop these 2 at the top of the page to add them as new tracks.",
  );
});

test("a Projects-page row says how many tracks a drop adds, and the badge names the project", () => {
  expect(addTracksLabel(4)).toBe("Add 4 tracks");
  expect(addTracksLabel(1)).toBe("Add 1 track");
  expect(addTracksLabel(null)).toBe("Add tracks");
  expect(projectRowBadge(4, "Harbour lights")).toBe("4 new tracks in Harbour lights");
  expect(projectRowBadge(1, "Harbour lights")).toBe("1 new track in Harbour lights");
  expect(projectRowBadge(null, "Harbour lights")).toBe("New tracks in Harbour lights");
});

// Cancelling uploads of dropped tracks (#344).
test("the pending line counts every unfinished new track and names only the states that have some", () => {
  expect(pendingLine({ uploading: 1, waiting: 11, failed: 0 })).toEqual({ lead: "Adding 12 tracks", rest: "1 uploading, 11 waiting" });
  expect(pendingLine({ uploading: 3, waiting: 9, failed: 0 })).toEqual({ lead: "Adding 12 tracks", rest: "3 uploading, 9 waiting" });
  expect(pendingLine({ uploading: 1, waiting: 0, failed: 0 })).toEqual({ lead: "Adding 1 track", rest: "1 uploading" });
  expect(pendingLine({ uploading: 0, waiting: 2, failed: 0 })).toEqual({ lead: "Adding 2 tracks", rest: "2 waiting" });
  expect(pendingLine({ uploading: 1, waiting: 2, failed: 1 })).toEqual({ lead: "Adding 4 tracks", rest: "1 uploading, 2 waiting, 1 failed" });
});

test("the pending line goes once nothing is uploading or waiting, even with failed rows left", () => {
  expect(pendingLine({ uploading: 0, waiting: 0, failed: 0 })).toBeNull();
  expect(pendingLine({ uploading: 0, waiting: 0, failed: 2 })).toBeNull();
});

test("the note after Cancel all says how many, singular for one, and names tracks it couldn't remove", () => {
  expect(cancelledNotice(12, 0)).toEqual({ text: "Cancelled 12 uploads and removed their tracks.", tone: "quiet" });
  expect(cancelledNotice(1, 0)).toEqual({ text: "Cancelled 1 upload and removed its track.", tone: "quiet" });
  const one = cancelledNotice(12, 1);
  expect(one.tone).toBe("danger");
  expect(one.text).toContain("couldn't remove 1 track: it stays");
  expect(cancelledNotice(3, 2).text).toContain("couldn't remove 2 tracks: they stay");
});

test("a link leaves the uploads only when it goes outside the path that holds them (#355)", () => {
  // A project's uploads live in its layout: its tracks and Add track keep them.
  expect(leavesUploads("/projects/p1", "/projects/p1")).toBe(false);
  expect(leavesUploads("/projects/p1/", "/projects/p1")).toBe(false);
  expect(leavesUploads("/projects/p1/tracks/new", "/projects/p1")).toBe(false);
  expect(leavesUploads("/projects/p1", "/projects/p1/")).toBe(false);
  // Projects, another project (even one whose id starts the same), anywhere else: they stop.
  expect(leavesUploads("/projects", "/projects/p1")).toBe(true);
  expect(leavesUploads("/projects/p2", "/projects/p1")).toBe(true);
  expect(leavesUploads("/projects/p10", "/projects/p1")).toBe(true);
  expect(leavesUploads("/", "/projects/p1")).toBe(true);
  // The root as the holder keeps every path.
  expect(leavesUploads("/projects", "/")).toBe(false);
});

test("a track's row and its player are both that track's drop targets; anything else is the page", () => {
  expect(targetTrackId(rowTarget("abc"))).toBe("abc");
  expect(targetTrackId(playerTarget("abc"))).toBe("abc");
  expect(rowTarget("abc")).not.toBe(playerTarget("abc")); // each lights up on its own
  expect(targetTrackId(null)).toBeNull();
  expect(targetTrackId("project:abc")).toBeNull();
});
