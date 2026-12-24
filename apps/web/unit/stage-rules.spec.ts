import { expect, test } from "@playwright/test";
import { groupByTurn, namedTracks, partlyApproved, projectStage, rowNextStep, type StageFacts } from "../src/lib/stage-rules";

// A project's stage and whose turn it is (#229): the table in docs/specs/920-whose-turn/README.md.

const shared: StageFacts = { reviewable: 3, approved: 0, changes: 0, linkLive: true, delivery: null };
const stage = (p: Partial<StageFacts>) => {
  const s = projectStage({ ...shared, ...p });
  return `${s.stage}/${s.turn}`;
};

test("projectStage: Draft until a client can get in and hear something", () => {
  expect(stage({ linkLive: false })).toBe("draft/studio");
  expect(stage({ reviewable: 0, linkLive: false })).toBe("draft/studio");
  expect(stage({ reviewable: 0 })).toBe("draft/studio"); // a live link with nothing to play
  // A link turned off or closed puts it back in Draft, requests and part approvals included.
  expect(stage({ linkLive: false, changes: 1, approved: 1 })).toBe("draft/studio");
});

test("projectStage: in review it's the client's turn until a review asks for changes", () => {
  expect(stage({})).toBe("review/client");
  expect(stage({ approved: 2 })).toBe("review/client");
  expect(stage({ changes: 1 })).toBe("changes/studio");
  expect(stage({ approved: 2, changes: 1 })).toBe("changes/studio");
});

test("projectStage: Approved once every track with a mix is, with or without a live link", () => {
  expect(stage({ approved: 3 })).toBe("approved/studio");
  expect(stage({ approved: 3, linkLive: false })).toBe("approved/studio");
});

test("projectStage: released files win over everything, and wait for the client until paid", () => {
  const unpaid = { awaitingPayment: true, claimed: false };
  const done = { awaitingPayment: false, claimed: false };
  expect(stage({ delivery: unpaid })).toBe("payment/client");
  expect(stage({ delivery: { ...unpaid, claimed: true } })).toBe("payment/studio");
  expect(stage({ delivery: done })).toBe("delivered/done");
  expect(stage({ delivery: done, changes: 1, linkLive: false })).toBe("delivered/done"); // a newer mix in review doesn't undo it
});

test("groupByTurn: your turn, then the client's, then delivered; order kept, empty groups left out", () => {
  const p = (id: string, turn: "studio" | "client" | "done") => ({ id, turn });
  const groups = groupByTurn([p("a", "done"), p("b", "studio"), p("c", "done"), p("d", "studio")]);
  expect(groups.map((g) => [g.label, g.projects.map((x) => x.id).join("")])).toEqual([["Your turn", "bd"], ["Delivered", "ac"]]);
  expect(groupByTurn([])).toEqual([]);
});

test("rowNextStep: the words under each stage", () => {
  const row = { stage: "draft", turn: "studio", reviewable: 2, changes: 0, paymentRequired: false } as const;
  expect(rowNextStep(row)).toBe("Next: share it with your client");
  expect(rowNextStep({ ...row, reviewable: 0 })).toBe("Next: add a mix");
  expect(rowNextStep({ ...row, stage: "changes", changes: 1 })).toBe("Next: a new mix for 1 track");
  expect(rowNextStep({ ...row, stage: "changes", changes: 2 })).toBe("Next: new mixes for 2 tracks");
  expect(rowNextStep({ ...row, stage: "approved" })).toBe("Next: release the files");
  expect(rowNextStep({ ...row, stage: "approved", paymentRequired: true })).toBe("Next: release the files, locked until paid");
  expect(rowNextStep({ ...row, stage: "payment", turn: "client" })).toBe("Files unlock when you mark it paid");
  expect(rowNextStep({ ...row, stage: "payment" })).toBe("Next: check the payment · client says they’ve paid");
  expect(rowNextStep({ ...row, stage: "review", turn: "client" })).toBeNull();
  expect(rowNextStep({ ...row, stage: "delivered", turn: "done" })).toBeNull();
});

test("partlyApproved: only between none and all", () => {
  expect(partlyApproved({ reviewable: 4, approved: 2 })).toBe("2 of 4 approved");
  expect(partlyApproved({ reviewable: 4, approved: 0 })).toBeNull();
  expect(partlyApproved({ reviewable: 1, approved: 1 })).toBeNull();
});

test("namedTracks: three names, then a count", () => {
  expect(namedTracks(["a", "b", "c"])).toEqual({ named: ["a", "b", "c"], more: 0 });
  expect(namedTracks(["a", "b", "c", "d", "e"])).toEqual({ named: ["a", "b", "c"], more: 2 });
});
