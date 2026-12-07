// The client's side of a release (#583, flow review #541): the Files card's lines and the folded review line.
import { expect, test } from "@playwright/test";
import { filesCount, filesSummary } from "../src/lib/delivery-rules";
import { myReviewLine, type ReviewStatusRow } from "../src/lib/review-rules";

const MB = 1024 * 1024;

test.describe("filesSummary", () => {
  test("tracks and extra files, with the total", () => {
    const files = [...Array(5)].map(() => ({ extra: false, sizeBytes: 5.5 * MB })).concat([
      { extra: true, sizeBytes: 176 * 1024 },
      { extra: true, sizeBytes: 2.3 * MB },
    ]);
    expect(filesSummary(files)).toBe("5 tracks and 2 extra files, 30 MB");
  });
  test("one track", () => expect(filesSummary([{ extra: false, sizeBytes: 5.5 * MB }])).toBe("1 track, 5.5 MB"));
  test("one track and one extra file", () =>
    expect(filesSummary([{ extra: false, sizeBytes: MB }, { extra: true, sizeBytes: MB }])).toBe("1 track and 1 extra file, 2.0 MB"));
  test("only extra files say files", () => expect(filesSummary([{ extra: true, sizeBytes: MB }, { extra: true, sizeBytes: MB }])).toBe("2 files, 2.0 MB"));
});

test.describe("filesCount", () => {
  test("one file", () => expect(filesCount([{ sizeBytes: 5.5 * MB }])).toBe("1 file (5.5 MB)"));
  test("several", () => expect(filesCount([{ sizeBytes: 20 * MB }, { sizeBytes: 10 * MB }])).toBe("2 files (30 MB)"));
});

test.describe("myReviewLine", () => {
  const row = (id: string, verdict: string | null, at: string | null = null): ReviewStatusRow => ({
    track_id: id,
    current_version_id: "v",
    current_version_number: 1,
    approved_version_number: null,
    approved_by: null,
    also_approved: null,
    requested_by: null,
    my_approval_id: null,
    my_verdict: verdict,
    my_verdict_at: at,
  });
  const album = ["Low Tide", "Paper Lanterns", "Glasshouse", "Northbound", "Coda"].map((title, i) => ({ id: `t${i}`, title }));

  test("approvals and a change request, dated by the latest", () => {
    const rows = album.map((t, i) =>
      row(t.id, i === 4 ? "request_changes" : "approve", i === 2 ? "2026-12-07T20:00:00Z" : "2026-12-06T10:00:00+00:00"),
    );
    expect(myReviewLine(album, rows)).toEqual({ text: "You approved 4 tracks and asked for changes on Coda", at: "2026-12-07T20:00:00Z" });
  });
  test("one approved track says track", () =>
    expect(myReviewLine(album, [row("t0", "approve", "2026-12-07T00:00:00Z")])?.text).toBe("You approved 1 track"));
  test("only change requests, listed", () =>
    expect(
      myReviewLine(album, [row("t1", "request_changes", "2026-12-07T00:00:00Z"), row("t4", "request_changes", "2026-12-07T00:00:00Z")])?.text,
    ).toBe("You asked for changes on Paper Lanterns and Coda"));
  test("a single names its track", () =>
    expect(myReviewLine([{ id: "s", title: "Slow Burn" }], [row("s", "approve", "2026-12-07T00:00:00Z")])?.text).toBe("You approved Slow Burn"));
  test("no own verdict: null", () => expect(myReviewLine(album, album.map((t) => row(t.id, null)))).toBeNull());
  test("a verdict without a time is left out", () => expect(myReviewLine(album, [row("t0", "approve", null)])).toBeNull());
  test("rows for tracks not listed are ignored", () =>
    expect(myReviewLine(album.slice(0, 1), [row("t9", "approve", "2026-12-07T00:00:00Z")])).toBeNull());
});
