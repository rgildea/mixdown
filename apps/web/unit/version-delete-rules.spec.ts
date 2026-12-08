// Delete one version (#138, ADR 0016).
import { expect, test } from "@playwright/test";
import { DELIVERED_DELETE, DELIVERED_DELETE_MESSAGE } from "../src/lib/delivery-rules";
import { currentAfterDelete, deleteBlocker, deleteVersionOutcome, VERSION_NOT_ALLOWED } from "../src/lib/version-delete-rules";


test("deleteBlocker: comments first, then reviews, then the only version", () => {
  expect(deleteBlocker({ comments: 0, reviewed: false }, 3)).toBeNull();
  expect(deleteBlocker({ comments: 1, reviewed: false }, 3)).toBe("Has 1 comment");
  expect(deleteBlocker({ comments: 2, reviewed: true }, 3)).toBe("Has 2 comments");
  expect(deleteBlocker({ comments: 0, reviewed: true }, 3)).toBe("In a review");
  expect(deleteBlocker({ comments: 0, reviewed: false }, 1)).toBe("Only version");
  expect(deleteBlocker({ comments: 0, reviewed: true }, 1)).toBe("In a review");
  expect(deleteBlocker({ comments: 0, reviewed: false }, 0)).toBe("Only version");
});

test("currentAfterDelete: the current one stays, else the latest remaining", () => {
  const vs = [
    { id: "a", version_number: 1 },
    { id: "b", version_number: 2 },
    { id: "c", version_number: 4 },
  ];
  expect(currentAfterDelete(vs, "a", "b")?.id).toBe("b");
  expect(currentAfterDelete(vs, "b", "b")?.id).toBe("c");
  expect(currentAfterDelete(vs, "c", "c")?.id).toBe("b");
  // No pointer (or a stale one): the latest remaining.
  expect(currentAfterDelete(vs, "a", null)?.id).toBe("c");
  expect(currentAfterDelete(vs, "a", "gone")?.id).toBe("c");
  expect(currentAfterDelete([{ id: "a", version_number: 1 }], "a", "a")).toBeNull();
  expect(currentAfterDelete([], "a", null)).toBeNull();
});

test("deleteVersionOutcome: maps each refusal and success", () => {
  const row = { object_key: "k" };
  expect(deleteVersionOutcome({ error: null, row })).toEqual({ ok: true });
  expect(deleteVersionOutcome({ error: { code: "42501" }, row: null })).toEqual({ ok: false, error: VERSION_NOT_ALLOWED });
  expect(deleteVersionOutcome({ error: null, row: null }).ok).toBe(false);
  expect(deleteVersionOutcome({ error: { code: "MX422" }, row: null })).toEqual({
    ok: false,
    error: "This is the track's only version. Delete the track instead.",
  });
  expect(deleteVersionOutcome({ error: { code: DELIVERED_DELETE }, row: null })).toEqual({
    ok: false,
    error: DELIVERED_DELETE_MESSAGE,
  });
  const fk = (table: string) =>
    deleteVersionOutcome({
      error: { code: "23503", message: `update or delete on table "versions" violates foreign key constraint on table "${table}"` },
      row: null,
    });
  expect(fk("comments")).toEqual({ ok: false, error: "Someone commented on this version, so it can't be deleted. Delete the track instead." });
  expect(fk("review_actions")).toEqual({ ok: false, error: "This version is in a review, so it can't be deleted. Delete the track instead." });
  expect(deleteVersionOutcome({ error: { code: "XX000" }, row: null })).toEqual({ ok: false, error: "Couldn't delete the version. Try again." });
});
