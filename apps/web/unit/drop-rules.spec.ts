// Dropping files on a project page or a Projects-page row (#329): what each target says during a drag. E2E
// (drop-on-project.spec.ts) drops files on each target; these cover the labels' edge cases.
import { expect, test } from "@playwright/test";
import { addTracksLabel, dropBadge, newTracksLabel, projectRowBadge, refusedMessage, rowDropState } from "../src/lib/drop-rules";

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
    "One file per version. Drop a single file on Long way round, or drop these 2 beside the track list to add them as new tracks.",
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
