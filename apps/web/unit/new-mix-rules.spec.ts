import { expect, test } from "@playwright/test";
import { landingHeading, newMixes, saidLine, waitingHeading, waitingLine, type MyComment } from "../src/lib/new-mix-rules";
import type { ReviewStatusRow } from "../src/lib/review-rules";

// Which tracks have a new mix for a returning client (#927, RG 2026-12-24).

const row = (id: string, current: number | null, last: [ReviewStatusRow["my_last_verdict"], number, string?] | null = null): ReviewStatusRow => ({
  track_id: id,
  current_version_id: current === null ? null : `${id}-v${current}`,
  current_version_number: current,
  approved_version_number: null,
  approved_by: null,
  also_approved: null,
  requested_by: null,
  my_approval_id: null,
  my_last_verdict: last?.[0] ?? null,
  my_last_version_number: last?.[1] ?? null,
  my_last_verdict_at: last ? (last[2] ?? "2026-12-20T12:00:00+00:00") : null,
});
const comment = (track: string, version: number, more: Partial<MyComment> = {}): MyComment => ({
  id: `${track}-c${version}`, track_id: track, version_number: version, parent_id: null, resolved_at: null, replies: [], ...more,
});
const reply = (at: string, by = "R.G.", studio = true) => ({ author_name: by, author_is_studio: studio, created_at: at });
const T = [{ id: "a", title: "Low Tide" }, { id: "b", title: "Glasshouse" }, { id: "c", title: "Northbound" }];
const ids = (rows: ReviewStatusRow[], comments: MyComment[] = []) => newMixes(T, rows, comments).map((m) => m.trackId);

test("a new mix: reviewed or commented on an earlier version, and not reviewed the current one", () => {
  expect(ids([row("a", 1, ["approve", 1]), row("b", 2, ["request_changes", 1]), row("c", 1, ["approve", 1])])).toEqual(["b"]);
  // An approval of v1 counts as much as a change request, and so does one taken back.
  expect(ids([row("a", 2, ["approve", 1]), row("b", 3, ["withdrawn", 2])])).toEqual(["a", "b"]);
  // Only commented; a resolved comment and a reply of theirs count too.
  expect(ids([row("a", 2)], [comment("a", 1)])).toEqual(["a"]);
  expect(ids([row("a", 2)], [comment("a", 1, { resolved_at: "2026-12-21T00:00:00Z" })])).toEqual(["a"]);
  expect(ids([row("a", 2)], [comment("a", 1, { parent_id: "x" })])).toEqual(["a"]);
  // Commenting on the new mix isn't reviewing it.
  expect(ids([row("a", 2, ["request_changes", 1])], [comment("a", 2)])).toEqual(["a"]);
});

test("no new mix: only listened, already reviewed, no mix, or an older version made current", () => {
  expect(ids([row("a", 2), row("b", null)])).toEqual([]);
  expect(ids([row("a", 2, ["approve", 2]), row("b", 2, ["withdrawn", 2])], [comment("a", 1), comment("b", 1)])).toEqual([]);
  // Their comment is on v2; the studio went back to v1.
  expect(ids([row("a", 1)], [comment("a", 2)])).toEqual([]);
  expect(ids([], [comment("a", 1)])).toEqual([]);
});

test("what they last said: the verdict leads on its version, a comment on a later version comes after it", () => {
  const said = (r: ReviewStatusRow, c: MyComment[]) => saidLine(newMixes(T, [r], c)[0]);
  expect(said(row("a", 2, ["request_changes", 1]), [comment("a", 1)])).toBe("You asked for changes on v1.");
  expect(said(row("a", 2, ["approve", 1]), [])).toBe("You approved v1.");
  expect(said(row("a", 2, ["withdrawn", 1]), [])).toBe("Your approval of v1 was withdrawn.");
  expect(said(row("a", 4, ["approve", 1]), [comment("a", 3), comment("a", 2)])).toBe("You commented on v3.");
});

test("answered: their open comments on earlier versions that the studio replied to since their review", () => {
  const answered = (r: ReviewStatusRow, c: MyComment[]) => {
    const m = newMixes(T, [r], c)[0];
    return [m.answered, m.replies, m.repliedBy];
  };
  const after = "2026-12-21T09:00:00+00:00";
  const asked = row("b", 2, ["request_changes", 1]);
  expect(answered(asked, [comment("b", 1, { replies: [reply(after), reply(after, "K.")] })])).toEqual([["b-c1"], 2, ["R.G.", "K."]]);
  // Resolved, on the current version, a client's reply, or a reply from before the review they sent: nothing new.
  expect(answered(asked, [comment("b", 1, { replies: [reply(after)], resolved_at: after })])).toEqual([[], 0, []]);
  expect(answered(asked, [comment("b", 2, { replies: [reply(after)] })])).toEqual([[], 0, []]);
  expect(answered(asked, [comment("b", 1, { replies: [reply(after, "D.", false)] })])).toEqual([[], 0, []]);
  expect(answered(asked, [comment("b", 1, { replies: [reply("2026-12-19T09:00:00+00:00")] })])).toEqual([[], 0, []]);
  // Never sent a review: any reply is news.
  expect(answered(row("b", 2), [comment("b", 1, { replies: [reply("2026-12-19T09:00:00+00:00")] })])).toEqual([["b-c1"], 1, ["R.G."]]);
});

test("the landing names one or two tracks and counts from three; the bar names two, then how many more", () => {
  const m = (...titles: string[]) => titles.map((title) => ({ title }));
  expect(landingHeading(m("Glasshouse"))).toBe("Glasshouse has a new mix");
  expect(landingHeading(m("Undertow", "Salt Road"))).toBe("Undertow and Salt Road have new mixes");
  expect(landingHeading(m("A", "B", "C"))).toBe("3 tracks have new mixes");
  expect(waitingHeading(1)).toBe("1 new mix to review");
  expect(waitingHeading(2)).toBe("2 new mixes to review");
  expect(waitingLine(m("Glasshouse"), 3, 3)).toBe("Glasshouse · you approved the other 3");
  expect(waitingLine(m("Undertow", "Salt Road"), 1, 1)).toBe("Undertow and Salt Road · you approved the other one");
  expect(waitingLine(m("A", "B", "C", "D"), 2, 1)).toBe("A, B and 2 more");
  expect(waitingLine(m("Northbound"), 0, 0)).toBe("Northbound");
});
