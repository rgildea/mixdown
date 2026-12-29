// Review emails to the studio (ADR 0020, #171, approved mockups).
import { expect, test } from "@playwright/test";
import {
  approvedSubject,
  trackUrl,
  renderProjectApprovedEmail,
  renderReviewEmail,
  reviewCountsLine,
  reviewShort,
  reviewSubject,
  type EmailReview,
  type EmailTrack,
  type EmailVerdict,
} from "../src/lib/email-templates";

const v = (n: number, verdict: EmailVerdict["verdict"], open = 0): EmailVerdict => ({
  n,
  track_id: `71000000-0000-4000-8000-00000000000${n}`,
  title: ["Headlights", "Overpass", "Low tide", "Last exit"][n - 1],
  version_number: n + 1,
  verdict,
  open_comments: open,
});
const tr = (n: number, approved_by: string, over: Partial<EmailTrack> = {}): EmailTrack => {
  const { track_id, title } = v(n, "approve");
  return { n, track_id, title, version_number: 3, open_comments: 0, approved_by, recorder: null, ...over };
};
const review = (over: Partial<EmailReview> = {}): EmailReview => ({
  display_name: "J.M.",
  note: "Sounds great overall.",
  created_at: "2026-11-27T21:12:00Z",
  recorder: null,
  arrived_via: null,
  track_count: 4,
  verdicts: [v(2, "request_changes", 2), v(1, "approve")],
  tracks: null,
  ...over,
});
const URL = "https://mixdown.example/projects/70000000-0000-4000-8000-000000000001";
const group = (r: EmailReview) => ({ project_title: "Night drive", studio: "R.G. Productions", review: r });

test("reviewShort names what the review did", () => {
  expect(reviewShort([v(1, "approve"), v(2, "approve"), v(3, "request_changes")])).toBe("approved 2, requested changes on 1");
  expect(reviewShort([v(1, "approve")])).toBe("approved 1");
  expect(reviewShort([v(1, "request_changes"), v(2, "request_changes")])).toBe("requested changes on 2");
  expect(reviewShort([])).toBe("left a note");
});

test("reviewCountsLine counts against the project's tracks, and a single reads plainly", () => {
  expect(reviewCountsLine([v(1, "approve"), v(2, "approve"), v(3, "request_changes")], 4)).toBe("Approved 2 of 4 tracks, requested changes on 1");
  expect(reviewCountsLine([v(1, "approve")], 4)).toBe("Approved 1 of 4 tracks");
  expect(reviewCountsLine([v(1, "request_changes")], 2)).toBe("Requested changes on 1 of 2 tracks");
  expect(reviewCountsLine([], 4)).toBe("Left a note");
  expect(reviewCountsLine([v(1, "approve")], 1)).toBe("Approved");
  expect(reviewCountsLine([v(1, "request_changes")], 1)).toBe("Requested changes");
});

test("subjects: a client's review, a recorded one, and all approved", () => {
  expect(reviewSubject("Night drive", review())).toBe("Night drive: J.M. approved 1, requested changes on 1");
  expect(reviewSubject("Night drive", review({ recorder: "A.L.", verdicts: [v(2, "request_changes")] }))).toBe(
    "Night drive: review recorded for J.M. (requested changes on 1)",
  );
  expect(approvedSubject("Night drive", 4)).toBe("Night drive: all 4 tracks approved");
  expect(approvedSubject("Single", 1)).toBe("Single is approved");
});

test("a review email lists the verdicts in track order, each change request with its open comments and a link, and the review's note", () => {
  const mail = renderReviewEmail(group(review()), URL);
  expect(mail.subject).toBe("Night drive: J.M. approved 1, requested changes on 1");
  const lines = mail.text.split("\n");
  expect(lines).toContain("J.M. reviewed Night drive");
  expect(lines).toContain("Approved 1 of 4 tracks, requested changes on 1");
  expect(lines).toContain("J.M.'s note:");
  expect(mail.text.indexOf("01 Headlights v2 · Approved")).toBeLessThan(mail.text.indexOf("02 Overpass v3 · Changes requested"));
  expect(lines).toContain(`2 open comments: ${URL}?track=71000000-0000-4000-8000-000000000002#comments`);
  expect(mail.html).toContain("2 open comments · ");
  expect(mail.html).toContain(`href="${URL}?track=71000000-0000-4000-8000-000000000002#comments"`);
  expect(mail.html).toContain(">Open Overpass</a>");
  // An approval without open comments has no comment line.
  expect(mail.text).not.toContain("?track=71000000-0000-4000-8000-000000000001");
  expect(mail.text).toContain(URL);
  expect(mail.html).toContain(`href="${URL}"`);
  expect(mail.text).toContain("member of R.G. Productions");
});

test("a recorded review says who recorded it and how it arrived", () => {
  const mail = renderReviewEmail(group(review({ recorder: "A.L.", arrived_via: "call" })), URL);
  expect(mail.text).toContain("A.L. recorded a review from J.M.");
  expect(mail.text).toContain("Approved 1 of 4 tracks, requested changes on 1 · on a call");
  expect(mail.text).toContain("J.M.'s note (recorded by A.L.):");
  expect(mail.text).toContain("Reviews you record yourself aren't emailed to you.");
  // A client's own review never says how it arrived, even if a value were present.
  expect(renderReviewEmail(group(review({ arrived_via: "call" })), URL).text).not.toContain("on a call");
});

test("a note-only review has no track rows", () => {
  const mail = renderReviewEmail(group(review({ verdicts: [] })), URL);
  expect(mail.subject).toBe("Night drive: J.M. left a note");
  expect(mail.text).toContain("Left a note");
  expect(mail.html).not.toContain("Approved</span>");
});

test("every client-written value is escaped, and long notes are cut", () => {
  const mail = renderReviewEmail(
    {
      project_title: `<b>Night</b> & "drive"`,
      studio: "<i>S</i>",
      review: review({ display_name: "<J>", note: "x".repeat(900), verdicts: [v(1, "request_changes")] }),
    },
    URL,
  );
  expect(mail.html).not.toMatch(/<b>Night|<i>S|<J>/);
  expect(mail.html).toContain("&lt;b&gt;Night&lt;/b&gt; &amp; &quot;drive&quot;");
  expect(mail.text).toContain(`${"x".repeat(499)}…`);
  expect(mail.text).not.toContain("x".repeat(501));
});

test("the all-approved email lists every track with who approved it", () => {
  const tracks = [
    tr(2, "J.M.", { recorder: "A.L." }),
    tr(1, "K.L."),
  ];
  const mail = renderProjectApprovedEmail(group(review({ tracks, track_count: 2, note: "Send the masters." })), URL);
  expect(mail.subject).toBe("Night drive: all 2 tracks approved");
  expect(mail.html).toContain("All 2 tracks approved");
  expect(mail.text).toContain("Night drive is approved");
  expect(mail.text).toContain("The last approval came from J.M.");
  expect(mail.text.indexOf("01 Headlights v3 · Approved by K.L.")).toBeLessThan(mail.text.indexOf("02 Overpass v3 · Approved by J.M. · recorded by A.L."));
  expect(mail.text).toContain("Send the masters.");
  expect(mail.text).toContain("If a track gets a new mix, it needs approving again. We'll email you again once every track is approved.");
  const recorded = renderProjectApprovedEmail(group(review({ tracks, recorder: "A.L." })), URL);
  expect(recorded.text).toContain("The last approval came from J.M., recorded by A.L.");
});

test("a single's all-approved email reads plainly", () => {
  const tracks = [tr(1, "J.M.", { title: "Single", version_number: 2 })];
  const mail = renderProjectApprovedEmail({ project_title: "Single", studio: null, review: review({ tracks, track_count: 1, note: null }) }, URL);
  expect(mail.subject).toBe("Single is approved");
  expect(mail.html).toContain(">Approved</div>");
  expect(mail.text).toContain("member of your studio");
});

test("the all-approved email keeps the completing review's change requests (approved wins)", () => {
  const tracks = [
    tr(1, "K.L.", { version_number: 2, open_comments: 1 }),
    tr(2, "J.M."),
  ];
  const verdicts = [v(2, "approve"), v(1, "request_changes", 1)];
  const mail = renderProjectApprovedEmail(group(review({ tracks, verdicts, track_count: 2 })), URL);
  expect(mail.text).toContain("J.M. also requested changes:");
  expect(mail.text).toContain("01 Headlights v2 · Changes requested");
  expect(mail.text).toContain(`1 open comment: ${URL}?track=71000000-0000-4000-8000-000000000001#comments`);
  expect(mail.html).toContain("J.M. also requested changes");
  // Counted once, under the change request.
  expect(mail.text.match(/1 open comment: /g)).toHaveLength(1);
  // Without change requests there's no such section.
  expect(renderProjectApprovedEmail(group(review({ tracks, verdicts: [v(2, "approve")] })), URL).text).not.toContain("also requested");
});


test("change request lines: none, one and many open comments (#292)", () => {
  const text = (open: number) => renderReviewEmail(group(review({ verdicts: [v(1, "request_changes", open)] })), URL).text;
  expect(text(0)).toContain("No open comments: ");
  expect(text(1)).toContain("1 open comment: ");
  expect(text(5)).toContain("5 open comments: ");
});

test("an approved track shows its open comments with a link, in a review email and in all approved (#931)", () => {
  const line = `2 open comments: ${URL}?track=71000000-0000-4000-8000-000000000001#comments`;
  const one = renderReviewEmail(group(review({ verdicts: [v(1, "approve", 2)] })), URL);
  expect(one.text.split("\n")).toContain(line);
  expect(one.html).toContain(">Open Headlights</a>");
  const all = renderProjectApprovedEmail(group(review({ verdicts: [v(1, "approve", 2)], tracks: [tr(1, "J.M.", { open_comments: 2 }), tr(2, "K.L.")] })), URL);
  expect(all.text.split("\n")).toContain(line);
  expect(all.html).toContain(">Open Headlights</a>");
  expect(all.text).not.toContain("No open comments");
});

test("trackUrl selects the track on the project page and opens its comments", () => {
  expect(trackUrl("https://x.test/projects/p", "s1")).toBe("https://x.test/projects/p?track=s1#comments");
  expect(trackUrl("https://x.test/projects/p?a=1", "s 1")).toBe("https://x.test/projects/p?a=1&track=s%201#comments");
});

test("review and all-approved emails declare English for screen readers (#692)", () => {
  const tracks = [tr(1, "J.M.")];
  expect(renderReviewEmail(group(review()), URL).html).toMatch(/^<!doctype html><html lang="en">/);
  expect(renderProjectApprovedEmail(group(review({ tracks, track_count: 1 })), URL).html).toMatch(/^<!doctype html><html lang="en">/);
});
