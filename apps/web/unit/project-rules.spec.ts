// Project rules (ADR 0017, #199).
import { expect, test } from "@playwright/test";
import { REORDER_STALE, clientLinkPhrase, headerAction, lastUpdated, listStatus, moveItem, neighbourTracks, pageTitle, parseArchive, parseProjectDetails, parseTrackOrder, reorderTracksOutcome, parseTitle, pickStudioTrack, pickTrack, relativeAge, sortTracks, trackHref, trackCount, trackNumber } from "../src/lib/project-rules";

test("parseTitle: 1–200 characters once trimmed", () => {
  expect(parseTitle("  Night drive ")).toEqual({ ok: true, value: "Night drive" });
  expect(parseTitle("x".repeat(200))).toEqual({ ok: true, value: "x".repeat(200) });
  expect(parseTitle("x".repeat(201)).ok).toBe(false);
  expect(parseTitle("   ").ok).toBe(false);
  expect(parseTitle("").ok).toBe(false);
  expect(parseTitle(undefined).ok).toBe(false);
  expect(parseTitle(42).ok).toBe(false);
  expect(parseTitle("", "Track title")).toEqual({ ok: false, error: "Track title must be 1–200 characters." });
});

test("parseTitle: the edges a track rename hits (#137)", () => {
  expect(parseTitle("x")).toEqual({ ok: true, value: "x" });
  // Padding doesn't count toward the 200: the database checks the trimmed length too.
  expect(parseTitle(`  ${"x".repeat(200)}  `)).toEqual({ ok: true, value: "x".repeat(200) });
  // Inner spacing is the engineer's own and is kept.
  expect(parseTitle(" Long  way round (radio edit) ")).toEqual({ ok: true, value: "Long  way round (radio edit)" });
  expect(parseTitle("\t\n ").ok).toBe(false);
  expect(parseTitle(null).ok).toBe(false);
  expect(parseTitle(["Night drive"]).ok).toBe(false);
});

test("parseProjectDetails: trims, empty optional fields become null", () => {
  expect(parseProjectDetails({ title: " A ", artist: " The Vales ", clientName: " J.M. " })).toEqual({
    ok: true,
    value: { title: "A", artist: "The Vales", clientName: "J.M." },
  });
  expect(parseProjectDetails({ title: "A", artist: "   ", clientName: "" })).toEqual({
    ok: true,
    value: { title: "A", artist: null, clientName: null },
  });
  expect(parseProjectDetails({ title: "A" })).toEqual({ ok: true, value: { title: "A", artist: null, clientName: null } });
  expect(parseProjectDetails({ title: "A", artist: 7, clientName: null })).toEqual({
    ok: true,
    value: { title: "A", artist: null, clientName: null },
  });
});

test("parseProjectDetails: rejects a bad title and over-long artist or client", () => {
  expect(parseProjectDetails({ title: "" })).toEqual({ ok: false, error: "Title must be 1–200 characters." });
  expect(parseProjectDetails(null).ok).toBe(false);
  expect(parseProjectDetails("Night drive").ok).toBe(false);
  expect(parseProjectDetails({ title: "A", artist: "x".repeat(200) }).ok).toBe(true);
  expect(parseProjectDetails({ title: "A", artist: "x".repeat(201) })).toEqual({ ok: false, error: "Artist must be 200 characters or fewer." });
  expect(parseProjectDetails({ title: "A", clientName: "x".repeat(201) })).toEqual({ ok: false, error: "Client must be 200 characters or fewer." });
});

test("sortTracks: by position, ties by created_at, without changing the input", () => {
  const input = [
    { id: "c", position: 2, created_at: "2026-11-20T10:00:00Z" },
    { id: "b", position: 1, created_at: "2026-11-20T12:00:00Z" },
    { id: "a", position: 1, created_at: "2026-11-20T11:00:00Z" },
  ];
  expect(sortTracks(input).map((t) => t.id)).toEqual(["a", "b", "c"]);
  expect(input.map((t) => t.id)).toEqual(["c", "b", "a"]);
  expect(sortTracks([])).toEqual([]);
});

test("trackNumber: 1-based, two digits at least", () => {
  expect(trackNumber(0)).toBe("01");
  expect(trackNumber(8)).toBe("09");
  expect(trackNumber(9)).toBe("10");
  expect(trackNumber(99)).toBe("100");
});

test("trackCount", () => {
  expect(trackCount(0)).toBe("Empty");
  expect(trackCount(1)).toBe("1 track");
  expect(trackCount(4)).toBe("4 tracks");
});

test("lastUpdated: the newest of the project and its tracks", () => {
  const p = { created_at: "2026-11-20T10:00:00Z" };
  expect(lastUpdated(p, [])).toBe(p.created_at);
  expect(lastUpdated(p, [{ created_at: "2026-11-19T10:00:00Z" }])).toBe(p.created_at);
  expect(lastUpdated(p, [{ created_at: "2026-11-21T10:00:00Z" }, { created_at: "2026-11-22T10:00:00Z" }])).toBe("2026-11-22T10:00:00Z");
});

test("relativeAge: minutes, hours and days for the last week, then null for the date", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const ago = (ms: number) => relativeAge(new Date(now - ms).toISOString(), now);
  expect(ago(0)).toBe("Just now");
  expect(ago(59_999)).toBe("Just now");
  expect(ago(-5 * 60_000)).toBe("Just now");
  expect(ago(60_000)).toBe("1 min ago");
  expect(ago(59 * 60_000)).toBe("59 min ago");
  expect(ago(60 * 60_000)).toBe("1 h ago");
  expect(ago(23 * 3_600_000 + 59 * 60_000)).toBe("23 h ago");
  expect(ago(24 * 3_600_000)).toBe("1 d ago");
  expect(ago(7 * 86_400_000 - 1)).toBe("6 d ago");
  expect(ago(7 * 86_400_000)).toBeNull();
});

test("listStatus: an active delivery wins over the review status", () => {
  const changes = { kind: "changes" } as const;
  expect(listStatus(changes, null)).toEqual(changes);
  expect(listStatus({ kind: "none" }, null)).toEqual({ kind: "none" });
  expect(listStatus(changes, { payment: "free", paid_at: null })).toEqual({ kind: "released" });
  expect(listStatus(changes, { payment: "required", paid_at: null })).toEqual({ kind: "payment" });
  expect(listStatus({ kind: "approved" }, { payment: "required", paid_at: "2026-12-17T12:00:00Z" })).toEqual({ kind: "released" });
});

test("deleteProjectOutcome: database error, no row, deleted", async () => {
  const { deleteProjectOutcome, PROJECT_NOT_ALLOWED } = await import("../src/lib/project-rules");
  expect(deleteProjectOutcome({ row: null, error: true, withdrawn: false })).toEqual({ ok: false, error: "Couldn't delete the project. Try again." });
  expect(deleteProjectOutcome({ row: null, error: false, withdrawn: false })).toEqual({ ok: false, error: PROJECT_NOT_ALLOWED });
  expect(deleteProjectOutcome({ row: { title: "A" }, error: false, withdrawn: false })).toEqual({ ok: true, title: "A" });
  // The delivery was withdrawn first (#934): a delete that then fails says so, whichever way it failed.
  const half = { ok: false, error: "The delivery is withdrawn, but the project wasn't deleted. Try again." };
  expect(deleteProjectOutcome({ row: null, error: true, withdrawn: true })).toEqual(half);
  expect(deleteProjectOutcome({ row: null, error: false, withdrawn: true })).toEqual(half);
  expect(deleteProjectOutcome({ row: { title: "A" }, error: false, withdrawn: true })).toEqual({ ok: true, title: "A" });
});

test("pickTrack: ?track=<id> opens that playable track, else the first playable one", () => {
  const t = [
    { id: "a", playable: false },
    { id: "b", playable: true },
    { id: "c", playable: true },
    { id: "d", playable: false },
  ];
  expect(pickTrack(t, "b")).toBe(1);
  expect(pickTrack(t, "c")).toBe(2);
  expect(pickTrack(t, undefined)).toBe(1);
  expect(pickTrack(t, "a")).toBe(1); // no mix yet: first playable instead
  expect(pickTrack(t, "d")).toBe(1);
  expect(pickTrack(t, "x")).toBe(1); // not in this project
  expect(pickTrack(t, "")).toBe(1);
  expect(pickTrack(t, ["c", "b"])).toBe(2); // first of a repeated param
  expect(pickTrack(t, " c")).toBe(1); // exact id only
  expect(pickTrack([{ id: "a", playable: false }, { id: "b", playable: false }], "b")).toBe(0); // nothing playable: track 1
  expect(pickTrack([], "a")).toBe(-1);
  expect(pickTrack([{ id: "a", playable: true }], undefined)).toBe(0);
});

test("pickStudioTrack: ?track=<id> selects any track of the project, even one with no mix yet", () => {
  const t = [
    { id: "a", playable: false },
    { id: "b", playable: true },
    { id: "c", playable: false },
  ];
  expect(pickStudioTrack(t, "a")).toBe(0); // no mix yet: still selectable, to upload its first
  expect(pickStudioTrack(t, "c")).toBe(2);
  expect(pickStudioTrack(t, "b")).toBe(1);
  expect(pickStudioTrack(t, undefined)).toBe(1); // default: the first playable track
  expect(pickStudioTrack(t, "x")).toBe(1); // not in this project
  expect(pickStudioTrack(t, "")).toBe(1);
  expect(pickStudioTrack(t, ["c", "b"])).toBe(2); // first of a repeated param
  expect(pickStudioTrack(t, " a")).toBe(1); // exact id only
  expect(pickStudioTrack([{ id: "a", playable: false }, { id: "b", playable: false }], undefined)).toBe(0); // nothing playable: track 1
  expect(pickStudioTrack([], "a")).toBe(-1);
});

test("trackHref: the project page with a track selected, keeping ?v and ?t", () => {
  expect(trackHref("p", "s")).toBe("/projects/p?track=s");
  expect(trackHref("p", "s", { v: 2 })).toBe("/projects/p?track=s&v=2");
  expect(trackHref("p", "s", { t: "81" })).toBe("/projects/p?track=s&t=81");
  expect(trackHref("p", "s", { v: "1", t: 5 })).toBe("/projects/p?track=s&v=1&t=5");
  expect(trackHref("p", "s", { v: "", t: "" })).toBe("/projects/p?track=s"); // empty params dropped
  expect(trackHref("p", "s", { v: "1&x=2" })).toBe("/projects/p?track=s&v=1%26x%3D2"); // encoded, never a new param
});

test("parseArchive: only a boolean archived (#136)", () => {
  expect(parseArchive({ archived: true })).toEqual({ ok: true, value: true });
  expect(parseArchive({ archived: false })).toEqual({ ok: true, value: false });
  expect(parseArchive({ archived: "true" }).ok).toBe(false);
  expect(parseArchive({ archived: 1 }).ok).toBe(false);
  expect(parseArchive({ archived: null }).ok).toBe(false);
  expect(parseArchive({}).ok).toBe(false);
  expect(parseArchive([true]).ok).toBe(false);
  expect(parseArchive(null).ok).toBe(false);
  expect(parseArchive("archived").ok).toBe(false);
});

test("clientLinkPhrase: the client's name when the studio typed one (#136)", () => {
  expect(clientLinkPhrase("J.M.")).toBe("J.M.’s link");
  expect(clientLinkPhrase(null)).toBe("Your client’s link");
});

test("moveItem: moves one item, clamps out-of-range indexes, never mutates (#261)", () => {
  const abc = ["a", "b", "c"];
  expect(moveItem(abc, 2, 0)).toEqual(["c", "a", "b"]);
  expect(moveItem(abc, 0, 2)).toEqual(["b", "c", "a"]);
  expect(moveItem(abc, 1, 1)).toEqual(["a", "b", "c"]);
  expect(moveItem(abc, 0, 1)).toEqual(["b", "a", "c"]);
  expect(moveItem(abc, 0, 99)).toEqual(["b", "c", "a"]);
  expect(moveItem(abc, 2, -5)).toEqual(["c", "a", "b"]);
  expect(moveItem(abc, 9, 0)).toEqual(["c", "a", "b"]);
  expect(moveItem(abc, 1.7, 0)).toEqual(["b", "a", "c"]);
  expect(moveItem([], 0, 1)).toEqual([]);
  expect(moveItem(["a"], 0, 3)).toEqual(["a"]);
  expect(abc).toEqual(["a", "b", "c"]);
});

test("parseTrackOrder: unique uuids only (#261)", () => {
  const a = "6a000000-0000-0000-0000-0000000000a1";
  const b = "6A000000-0000-0000-0000-0000000000A2";
  expect(parseTrackOrder({ trackIds: [a, b] })).toEqual({ ok: true, value: [a, b.toLowerCase()] });
  expect(parseTrackOrder({ trackIds: [] })).toEqual({ ok: true, value: [] });
  expect(parseTrackOrder({ trackIds: [a, a.toUpperCase()] }).ok).toBe(false);
  expect(parseTrackOrder({ trackIds: [a, "nope"] }).ok).toBe(false);
  expect(parseTrackOrder({ trackIds: [a, 1] }).ok).toBe(false);
  expect(parseTrackOrder({ trackIds: a }).ok).toBe(false);
  expect(parseTrackOrder({ trackIds: Array.from({ length: 501 }, (_, i) => `6a000000-0000-0000-0000-${String(i).padStart(12, "0")}`) }).ok).toBe(false);
  expect(parseTrackOrder({}).ok).toBe(false);
  expect(parseTrackOrder([a]).ok).toBe(false);
  expect(parseTrackOrder(null).ok).toBe(false);
});

test("reorderTracksOutcome: not allowed, stale list, other errors (#261)", () => {
  expect(reorderTracksOutcome(null)).toEqual({ ok: true });
  expect(reorderTracksOutcome({ code: "42501" }).ok).toBe(false);
  expect(reorderTracksOutcome({ code: "22023" })).toEqual({ ok: false, error: REORDER_STALE });
  expect(reorderTracksOutcome({ code: "XX000" }).ok).toBe(false);
  expect(reorderTracksOutcome({}).ok).toBe(false);
});

test("neighbourTracks: the nearest playable track either side, skipping tracks with no mix (#105)", () => {
  const t = (...p: boolean[]) => p.map((playable) => ({ playable }));
  expect(neighbourTracks(t(true, true, true), 1)).toEqual({ prev: 0, next: 2 });
  expect(neighbourTracks(t(true, true, true), 0)).toEqual({ prev: null, next: 1 }); // first: no Previous
  expect(neighbourTracks(t(true, true, true), 2)).toEqual({ prev: 1, next: null }); // last: no Next
  expect(neighbourTracks(t(true, false, true, false, true), 2)).toEqual({ prev: 0, next: 4 }); // skips unplayable
  expect(neighbourTracks(t(false, true, false), 1)).toEqual({ prev: null, next: null }); // the only playable one
  // The open track itself may have no mix (the studio's page selects one to upload its first).
  expect(neighbourTracks(t(true, false, true), 1)).toEqual({ prev: 0, next: 2 });
  expect(neighbourTracks(t(true), 0)).toEqual({ prev: null, next: null }); // a single
  expect(neighbourTracks([], 0)).toEqual({ prev: null, next: null });
  expect(neighbourTracks(t(true, true), -1)).toEqual({ prev: null, next: null });
  expect(neighbourTracks(t(true, true), 2)).toEqual({ prev: null, next: null });
});

test("pageTitle: the page, then its project, then the app (#686)", () => {
  expect(pageTitle("Projects")).toBe("Projects · Mixdown");
  expect(pageTitle("Release files", "Night drive")).toBe("Release files · Night drive · Mixdown");
  expect(pageTitle("Night drive")).toBe("Night drive · Mixdown");
});

test("headerAction: amber follows the project's next step (#696)", () => {
  const p = { tracks: 2, mixes: 2, liveLink: true, allApproved: false, released: false };
  // No tracks: Add track, whatever else is true.
  expect(headerAction({ ...p, tracks: 0, mixes: 0, liveLink: false })).toBe("add-track");
  expect(headerAction({ ...p, tracks: 0, mixes: 0 })).toBe("add-track");
  // Tracks but no mix yet (#534): none (Share shows, with nothing to play yet); live link or not.
  expect(headerAction({ ...p, mixes: 0, liveLink: false })).toBeNull();
  expect(headerAction({ ...p, mixes: 0 })).toBeNull();
  // One mix is enough for Share.
  expect(headerAction({ ...p, mixes: 1, liveLink: false })).toBe("share");
  // Tracks but no live link (none, or a closed one): Share, even with every track approved (a recorded review, #178).
  expect(headerAction({ ...p, liveLink: false })).toBe("share");
  expect(headerAction({ ...p, liveLink: false, allApproved: true })).toBe("share");
  // Released, then the link revoked or closed: Share again, since clients collect released files through the link.
  expect(headerAction({ ...p, liveLink: false, allApproved: true, released: true })).toBe("share");
  // A live link, every track approved, nothing released: Release files.
  expect(headerAction({ ...p, allApproved: true })).toBe("release");
  // Otherwise none: in review, or already released.
  expect(headerAction(p)).toBeNull();
  expect(headerAction({ ...p, allApproved: true, released: true })).toBeNull();
  expect(headerAction({ ...p, released: true })).toBeNull();
});
