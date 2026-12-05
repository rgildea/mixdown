// Delete one version (#138, ADR 0016).
import { expect, test } from "@playwright/test";
import { DELIVERED_DELETE, DELIVERED_DELETE_MESSAGE } from "../src/lib/delivery-rules";
import { currentAfterDelete, deletableKeys, deleteBlocker, deleteVersionOutcome, keyInTrackFolder, VERSION_NOT_ALLOWED } from "../src/lib/version-delete-rules";

const WS = "11111111-1111-1111-1111-111111111111";
const TRACK = "22222222-2222-2222-2222-222222222222";
const UUID = "33333333-3333-3333-3333-333333333333";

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

test("keyInTrackFolder: only a key this track's upload could have had", () => {
  const row = { workspace_id: WS, track_id: TRACK };
  expect(keyInTrackFolder(`${WS}/${TRACK}/v3-${UUID}.wav`, row)).toBe(true);
  expect(keyInTrackFolder(`${WS}/${TRACK}/v12-${UUID}.mp3`, row)).toBe(true);
  expect(keyInTrackFolder(`${WS}/${UUID}/v3-${UUID}.wav`, row)).toBe(false); // another track
  expect(keyInTrackFolder(`${UUID}/${TRACK}/v3-${UUID}.wav`, row)).toBe(false); // another workspace
  expect(keyInTrackFolder(`${WS}/${TRACK}/`, row)).toBe(false); // the whole folder
  // Every uploadable format (#24, #305); an extension we never upload is refused.
  for (const ext of ["flac", "aac", "m4a", "aiff", "aif"]) expect(keyInTrackFolder(`${WS}/${TRACK}/v4-${UUID}.${ext}`, row), ext).toBe(true);
  expect(keyInTrackFolder(`${WS}/${TRACK}/v3-${UUID}.ogg`, row)).toBe(false);
  expect(keyInTrackFolder(`${WS}/${TRACK}/../x/v3-${UUID}.wav`, row)).toBe(false);
  expect(keyInTrackFolder(`k/a.wav`, row)).toBe(false);
  expect(keyInTrackFolder(null, row)).toBe(false);
  expect(keyInTrackFolder(42, row)).toBe(false);
});

test("deletableKeys: the object and its client preview's key, plus an AIFF's playback copy only at the key its original implies (#305)", () => {
  const row = { workspace_id: WS, track_id: TRACK };
  const aiff = `${WS}/${TRACK}/v3-${UUID}.aiff`;
  const copy = `${WS}/${TRACK}/v3-${UUID}.play.flac`;
  const preview = `${WS}/${TRACK}/v3-${UUID}.preview.m4a`;
  expect(deletableKeys({ ...row, object_key: `${WS}/${TRACK}/v3-${UUID}.wav` })).toEqual([`${WS}/${TRACK}/v3-${UUID}.wav`, preview]);
  expect(deletableKeys({ ...row, object_key: `${WS}/${TRACK}/v3-${UUID}.wav`, playback_object_key: null })).toHaveLength(2);
  expect(deletableKeys({ ...row, object_key: aiff, playback_object_key: copy })).toEqual([aiff, copy, preview]);
  // Anything else deletes nothing.
  expect(deletableKeys({ ...row, object_key: aiff, playback_object_key: `${WS}/${UUID}/v3-${UUID}.play.flac` })).toBeNull();
  expect(deletableKeys({ ...row, object_key: aiff, playback_object_key: `${WS}/${TRACK}/v4-${UUID}.play.flac` })).toBeNull();
  expect(deletableKeys({ ...row, object_key: `${WS}/${TRACK}/v3-${UUID}.wav`, playback_object_key: copy })).toBeNull();
  expect(deletableKeys({ ...row, object_key: aiff, playback_object_key: 42 })).toBeNull();
  expect(deletableKeys({ ...row, object_key: `${UUID}/${TRACK}/v3-${UUID}.aiff`, playback_object_key: copy })).toBeNull();
});

test("deletableKeys: the client preview's key (#455) always goes, saved or not (a worker may have stored it), and a saved key elsewhere deletes nothing", () => {
  const row = { workspace_id: WS, track_id: TRACK };
  const wav = `${WS}/${TRACK}/v3-${UUID}.wav`;
  const aiff = `${WS}/${TRACK}/v3-${UUID}.aiff`;
  const m4a = `${WS}/${TRACK}/v3-${UUID}.preview.m4a`;
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: m4a })).toEqual([wav, m4a]);
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: `${WS}/${TRACK}/v3-${UUID}.preview.mp3` })).toBeNull();
  expect(deletableKeys({ ...row, object_key: aiff, playback_object_key: `${WS}/${TRACK}/v3-${UUID}.play.flac`, preview_object_key: m4a }))
    .toEqual([aiff, `${WS}/${TRACK}/v3-${UUID}.play.flac`, m4a]);
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: null })).toEqual([wav, m4a]);
  expect(deletableKeys({ ...row, object_key: wav })).toEqual([wav, m4a]);
  // Anything else deletes nothing.
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: `${WS}/${TRACK}/v4-${UUID}.preview.m4a` })).toBeNull();
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: `${WS}/${TRACK}/v3-${UUID}.preview.ogg` })).toBeNull();
  expect(deletableKeys({ ...row, object_key: wav, preview_object_key: 7 })).toBeNull();
});

test("deleteVersionOutcome: maps each refusal, success and an R2 failure", () => {
  const row = { object_key: "k" };
  expect(deleteVersionOutcome({ error: null, row }, { ok: true })).toEqual({ ok: true, storageFailed: false });
  expect(deleteVersionOutcome({ error: null, row }, { ok: false })).toEqual({ ok: true, storageFailed: true });
  // A row whose key was outside its folder: deleted, R2 never called.
  expect(deleteVersionOutcome({ error: null, row }, null)).toEqual({ ok: true, storageFailed: true });
  expect(deleteVersionOutcome({ error: { code: "42501" }, row: null }, null)).toEqual({ ok: false, error: VERSION_NOT_ALLOWED });
  expect(deleteVersionOutcome({ error: null, row: null }, null).ok).toBe(false);
  expect(deleteVersionOutcome({ error: { code: "MX422" }, row: null }, null)).toEqual({
    ok: false,
    error: "This is the track's only version. Delete the track instead.",
  });
  expect(deleteVersionOutcome({ error: { code: DELIVERED_DELETE }, row: null }, null)).toEqual({
    ok: false,
    error: DELIVERED_DELETE_MESSAGE,
  });
  const fk = (table: string) =>
    deleteVersionOutcome(
      { error: { code: "23503", message: `update or delete on table "versions" violates foreign key constraint on table "${table}"` }, row: null },
      null,
    );
  expect(fk("comments")).toEqual({ ok: false, error: "Someone commented on this version, so it can't be deleted. Delete the track instead." });
  expect(fk("review_actions")).toEqual({ ok: false, error: "This version is in a review, so it can't be deleted. Delete the track instead." });
  expect(deleteVersionOutcome({ error: { code: "XX000" }, row: null }, null)).toEqual({ ok: false, error: "Couldn't delete the version. Try again." });
});
