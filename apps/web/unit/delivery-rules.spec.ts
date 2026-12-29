// Release files (#103, ADR 0025).
import { expect, test } from "@playwright/test";
import {
  clientFiles,
  clientWords,
  deliveredOnly,
  DELIVERY_GONE,
  DELIVERY_UNPAID,
  defaultDeliveryVersion,
  downloadRefusal,
  deliveredLabel,
  deliveryReason,
  maskAddress,
  newerThanDelivered,
  parseRelease,
  filesEmailMoment,
  releasedLine,
  releasedText,
  renderAsk,
  unapprovedWarning,
  type ClientDeliveryRow,
  type DeliveryVersion,
} from "../src/lib/delivery-rules";
import { nameList } from "../src/lib/review-rules";

const P = "11111111-1111-1111-1111-111111111111";
const T1 = "22222222-2222-2222-2222-222222222221";
const T2 = "22222222-2222-2222-2222-222222222222";
const V = (n: number) => `33333333-3333-3333-3333-33333333333${n}`;

const v = (n: number, renderOf: number | null = null): DeliveryVersion => ({
  id: V(n),
  version_number: n,
  name: `mix${n}`,
  original_filename: `mix${n}.wav`,
  size_bytes: n * 100,
  sha256: String(n).repeat(64),
  delivers_for_version_id: renderOf === null ? null : V(renderOf),
  mime_type: "audio/wav",
  sample_rate: 48000,
  channels: 2,
  source_sample_format: "int",
  source_bits: 24,
  bit_rate_kbps: null,
});

test("defaultDeliveryVersion: the newest render of the approved version, else the approved one, else the current one", () => {
  expect(defaultDeliveryVersion([v(1), v(2), v(3)], V(3), 2)?.id).toBe(V(2));
  expect(defaultDeliveryVersion([v(1), v(2), v(3, 2)], V(2), 2)?.id).toBe(V(3));
  expect(defaultDeliveryVersion([v(1), v(2), v(3, 2), v(4, 2)], V(2), 2)?.id).toBe(V(4));
  // A render of a version that isn't the approved one doesn't count.
  expect(defaultDeliveryVersion([v(1), v(2), v(3, 1)], V(3), 2)?.id).toBe(V(2));
  expect(defaultDeliveryVersion([v(1), v(2)], V(1), null)?.id).toBe(V(1));
  // No current id (shouldn't happen): the newest.
  expect(defaultDeliveryVersion([v(1), v(2)], null, null)?.id).toBe(V(2));
  // An approved number the track no longer has (deleted): the current one.
  expect(defaultDeliveryVersion([v(1), v(3)], V(3), 2)?.id).toBe(V(3));
  expect(defaultDeliveryVersion([], null, null)).toBeNull();
});

test("deliveryReason: approved, a render of the approved version, or unapproved", () => {
  const vs = [v(1), v(2), v(3, 2), v(4)];
  const approval = { approvedVersion: 2, approvedBy: "J.M.", changesBy: [] };
  expect(deliveryReason(vs, vs[1], approval)).toEqual({ kind: "approved", by: "J.M.", version: 2 });
  expect(deliveryReason(vs, vs[2], approval)).toEqual({ kind: "render", forVersion: 2 });
  expect(deliveryReason(vs, vs[3], approval)).toEqual({ kind: "unapproved", changesBy: [], approvedVersion: 2 });
  expect(deliveryReason(vs, vs[0], { approvedVersion: null, approvedBy: null, changesBy: ["J.M."] })).toEqual({
    kind: "unapproved",
    changesBy: ["J.M."],
    approvedVersion: null,
  });
});

test("unapprovedWarning: names the approved version, or who asked for changes, and never blocks", () => {
  expect(unapprovedWarning({ kind: "unapproved", changesBy: ["J.M."], approvedVersion: null }, 1, nameList)).toBe(
    "Not approved: J.M. asked for changes on v1. It goes out as it is if you release now.",
  );
  expect(unapprovedWarning({ kind: "unapproved", changesBy: [], approvedVersion: 2 }, 4, nameList)).toBe(
    "Not the approved version: v2 is approved, v4 isn't. It goes out as it is if you release now.",
  );
  expect(unapprovedWarning({ kind: "unapproved", changesBy: [], approvedVersion: null }, 1, nameList)).toBe(
    "Not approved yet. It goes out as it is if you release now.",
  );
});

test("parseRelease: a project, an explicit payment and one version per track", () => {
  const versions = [
    { trackId: T1, versionId: V(1) },
    { trackId: T2, versionId: V(2) },
  ];
  expect(parseRelease({ projectId: P, payment: "free", versions })).toEqual({
    projectId: P,
    payment: "free",
    versions: [
      { track_id: T1, version_id: V(1) },
      { track_id: T2, version_id: V(2) },
    ],
  });
  expect(parseRelease({ projectId: P, payment: "required", versions })?.payment).toBe("required");
  expect(parseRelease({ projectId: P, payment: null, versions })).toBeNull();
  expect(parseRelease({ projectId: P, payment: "paid", versions })).toBeNull();
  expect(parseRelease({ projectId: "x", payment: "free", versions })).toBeNull();
  expect(parseRelease({ projectId: P, payment: "free", versions: [] })).toBeNull();
  expect(parseRelease({ projectId: P, payment: "free", versions: [versions[0], versions[0]] })).toBeNull();
  expect(parseRelease({ projectId: P, payment: "free", versions: [{ trackId: T1, versionId: "nope" }] })).toBeNull();
  expect(parseRelease({ projectId: P, payment: "free", versions: [null] })).toBeNull();
  expect(parseRelease(null)).toBeNull();
  expect(parseRelease([])).toBeNull();
});

test("deliveredLabel and newerThanDelivered", () => {
  expect(deliveredLabel({ versionNumber: 3, approvedVersion: 2 })).toEqual({ tag: "Delivered v3", note: "for approved v2" });
  expect(deliveredLabel({ versionNumber: 2, approvedVersion: 2 })).toEqual({ tag: "Delivered v2", note: null });
  expect(deliveredLabel({ versionNumber: 1, approvedVersion: null })).toEqual({ tag: "Delivered v1", note: null });
  expect(newerThanDelivered({ versionNumber: 2, approvedVersion: 2 }, { version_number: 3 })).toBe(3);
  expect(newerThanDelivered({ versionNumber: 3, approvedVersion: 2 }, { version_number: 3 })).toBeNull();
  expect(newerThanDelivered({ versionNumber: 3, approvedVersion: 2 }, null)).toBeNull();
});

test("renderAsk: only when the track's current version is the approved one", () => {
  const status = (current: number | null, approved: number | null, by: string | null = "M.R.") => ({
    current_version_id: current === null ? null : V(current),
    current_version_number: current,
    approved_version_number: approved,
    approved_by: by,
  });
  expect(renderAsk(status(2, 2))).toEqual({ versionId: V(2), version: 2, by: "M.R." });
  expect(renderAsk(status(2, 2, null))).toBeNull(); // no counting approval named for it
  expect(renderAsk(status(3, 2, null))).toBeNull(); // v2 approved, v3 back in review: a new mix just uploads
  expect(renderAsk(status(3, 2))).toBeNull(); // an older approval with a newer current version
  expect(renderAsk(status(1, null, null))).toBeNull(); // never approved
  expect(renderAsk(status(null, null, null))).toBeNull(); // no mix yet
  expect(renderAsk(undefined)).toBeNull(); // no status row
});

// ---------- The client's Files card (#359) ----------
const row = (over: Partial<ClientDeliveryRow> = {}): ClientDeliveryRow => ({
  state: "released",
  delivery_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  payment_claimed_at: null,
  released_at: "2026-12-05T10:00:00Z",
  withdrawn_at: null,
  item_id: V(1),
  item_position: 1,
  kind: "version",
  title: "A",
  file_name: "a.wav",
  size_bytes: 100,
  is_approved_file: true,
  ...over,
});

test("clientFiles: nothing before release, or for a row it doesn't understand", () => {
  expect(clientFiles([])).toEqual({ state: "none" });
  expect(clientFiles([row({ state: "paid" })])).toEqual({ state: "none" });
  expect(clientFiles([row({ item_id: null, item_position: null, file_name: null, size_bytes: null })])).toEqual({ state: "none" });
  expect(clientFiles([row({ state: "withdrawn", withdrawn_at: null, item_id: null })])).toEqual({ state: "none" });
});

test("clientFiles: withdrawn is one line with the date", () => {
  expect(clientFiles([row({ state: "withdrawn", withdrawn_at: "2026-12-06T09:00:00Z", item_id: null, item_position: null })])).toEqual({
    state: "withdrawn",
    withdrawnAt: "2026-12-06T09:00:00Z",
  });
});

test("clientFiles: released files in delivery order with their total", () => {
  const f = clientFiles([row({ item_id: V(2), item_position: 2, title: "B", file_name: "b.wav", size_bytes: 50 }), row()]);
  expect(f).toEqual({
    state: "released",
    deliveryId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
    releasedAt: "2026-12-05T10:00:00Z",
    claimedAt: null,
    files: [
      { id: V(1), position: 1, title: "A", fileName: "a.wav", sizeBytes: 100, extra: false, versionId: null },
      { id: V(2), position: 2, title: "B", fileName: "b.wav", sizeBytes: 50, extra: false, versionId: null },
    ],
    totalBytes: 150,
    checksumsOnRecord: true,
  });
});

test("clientFiles: when a client said they've paid (#728)", () => {
  expect(clientFiles([row({ state: "locked", payment_claimed_at: "2026-12-06T09:00:00Z" })])).toMatchObject({ state: "locked", claimedAt: "2026-12-06T09:00:00Z" });
});

test("clientFiles: locked keeps the files; the checksum line needs every file to be the approved one", () => {
  const f = clientFiles([row({ state: "locked" }), row({ state: "locked", item_id: V(2), item_position: 2, is_approved_file: false })]);
  expect(f.state).toBe("locked");
  expect(f.state !== "none" && f.state !== "withdrawn" && f.checksumsOnRecord).toBe(false);
  expect(clientFiles([row({ title: null })])).toMatchObject({ files: [{ title: "a.wav" }] });
});

test("clientFiles: extra files (#358) come after the tracks, marked, and never hide or make the checksum line", () => {
  const extra = (n: number, approved: boolean | null = false) =>
    row({ item_id: V(n), item_position: n, kind: "file", title: `f${n}.zip`, file_name: `f${n}.zip`, size_bytes: 10, is_approved_file: approved });
  const f = clientFiles([extra(3), row(), extra(2)]);
  expect(f).toMatchObject({
    files: [{ position: 1, extra: false }, { position: 2, extra: true, title: "f2.zip" }, { position: 3, extra: true }],
    totalBytes: 120,
    checksumsOnRecord: true,
  });
  // Only extra files (a project whose every track was deleted can't be released, but the rule shouldn't claim it).
  expect(clientFiles([extra(1)])).toMatchObject({ checksumsOnRecord: false });
  // A track that isn't the approved file still hides it.
  expect(clientFiles([row({ is_approved_file: false }), extra(2)])).toMatchObject({ checksumsOnRecord: false });
});

test("downloadRefusal: no access is a 404 like any file; withdrawn and unpaid say why; anything else is a retry", () => {
  expect(downloadRefusal("42501")).toEqual({ status: 404, error: "Not found." });
  expect(downloadRefusal(DELIVERY_GONE)).toEqual({ status: 409, error: "These files are no longer available. Reload the page." });
  expect(downloadRefusal(DELIVERY_UNPAID).status).toBe(409);
  expect(downloadRefusal(DELIVERY_UNPAID).error).toMatch(/payment/);
  expect(downloadRefusal(undefined)).toEqual({ status: 500, error: "Couldn't get the file. Try again." });
  expect(downloadRefusal("XX000").status).toBe(500);
});

test("deliveredOnly: a status that says no more than Delivered vN (#584)", () => {
  const review = (currentVersion: number | null) => ({ kind: "review" as const, approvedVersion: null, currentVersion });
  const approved = { kind: "approved" as const, by: "J.M.", recordedBy: null, also: [], requestedBy: [] };
  // Delivered the approved version: just "Delivered v1".
  expect(deliveredOnly({ versionNumber: 1, approvedVersion: 1 }, approved)).toBe(true);
  // Delivered without an approval, nothing newer in review.
  expect(deliveredOnly({ versionNumber: 1, approvedVersion: null }, review(1))).toBe(true);
  expect(deliveredOnly({ versionNumber: 1, approvedVersion: null }, review(null))).toBe(true);
  // A delivery render says what it stands for.
  expect(deliveredOnly({ versionNumber: 3, approvedVersion: 2 }, approved)).toBe(false);
  // Changes asked, or a newer version in review, add a tag.
  expect(deliveredOnly({ versionNumber: 1, approvedVersion: 1 }, { kind: "changes", requestedBy: ["J.M."], recordedBy: null })).toBe(false);
  expect(deliveredOnly({ versionNumber: 1, approvedVersion: 1 }, review(2))).toBe(false);
});

test("clientWords: the client's name from the studio's notes, else your client (#584)", () => {
  expect(clientWords("J.M.")).toEqual({ name: "J.M.", Name: "J.M.", possessive: "J.M.'s" });
  expect(clientWords("  Jo  ")).toEqual({ name: "Jo", Name: "Jo", possessive: "Jo's" });
  expect(clientWords(null)).toEqual({ name: "your client", Name: "Your client", possessive: "your client's" });
  expect(clientWords("   ")).toEqual({ name: "your client", Name: "Your client", possessive: "your client's" });
});

test("releasedLine: who Mixdown emails about released files (#456), masked, or tell the client yourself", () => {
  const jm = { name: "J.M.", possessive: "J.M.'s" };
  expect(releasedText(releasedLine(jm, false, ["jm@example.test"]))).toBe(
    "The files are on J.M.'s review link now. Mixdown emails the 1 address that asked (j…@…) about 10 minutes after release; tell anyone else yourself.",
  );
  expect(releasedText(releasedLine(jm, true, ["jm@example.test", "kl@example.test"]))).toBe(
    "The files are on J.M.'s review link, locked until you mark the delivery paid. Mixdown emails the 2 addresses that asked (j…@…, k…@…) that they're ready once paid, and again when you mark it paid.",
  );
  expect(releasedText(releasedLine(jm, false, []))).toBe("The files are on J.M.'s review link now. Nobody asked for emails, so tell J.M. yourself.");
  expect(releasedLine(jm, false, []).masked).toEqual([]);
  expect(maskAddress(" éa@example.test")).toBe("é…@…");
  expect(releasedText(releasedLine(jm, false, ["jm@example.test"], true))).toBe(
    "The files are on J.M.'s review link now. Mixdown emails the 1 address that asked (j…@…) about 10 minutes after you marked it paid; tell anyone else yourself.",
  );  // An archived project's files emails are dropped (#593): the line promises none, whoever asked.
  expect(releasedText(releasedLine(jm, false, ["jm@example.test"], false, true))).toBe(
    "The files are on J.M.'s review link now. Mixdown doesn't email about an archived project, so tell J.M. yourself.",
  );
});

test("filesEmailMoment: the release, or Mark paid when it came after the release (#593)", () => {
  const rel = "2026-12-08T03:00:00.123456+00:00";
  expect(filesEmailMoment({ released_at: rel, paid_at: null })).toEqual({ at: rel, paid: false });
  // Marked paid after the release: that email is the last, to the addresses opted in by then.
  expect(filesEmailMoment({ released_at: rel, paid_at: "2026-12-08T04:00:00+00:00" })).toEqual({ at: "2026-12-08T04:00:00+00:00", paid: true });
  // A re-release of a paid delivery starts paid with the earlier paid_at: its email went at release.
  expect(filesEmailMoment({ released_at: rel, paid_at: "2026-12-07T09:00:00+00:00" })).toEqual({ at: rel, paid: false });
});
