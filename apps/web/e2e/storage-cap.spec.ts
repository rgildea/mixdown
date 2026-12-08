import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { uploadNextVersion } from "./projects";
import { wav } from "./share";
import { adminCreateTrack, adminSql, userRpc } from "./tamper";
import { DEV } from "./users";

// A storage cap per workspace (#573, ADR 0027). The database's rules are pgTAP's (storage_cap.test.sql); here, that the
// server holds them end to end: an upload past the studio's room is refused before anything is signed (in the app and
// through the raw API), a full studio is told on Projects and Profile, a cancelled upload frees its room at once, and
// one never finished frees it at the worker's check.
// Each test changes only this worker's own studio (DEV), and puts its limit back.

const workspaceOf = (trackId: string) => adminSql(`select workspace_id from public.tracks where id = '${trackId}'`);
const used = (ws: string) => Number(adminSql(`select private.storage_used('${ws}')`));
const uploadRows = (ws: string) => Number(adminSql(`select count(*) from private.storage_pending where workspace_id = '${ws}' and reason = 'upload'`));

test("an upload past the studio's room is refused before anything is signed", async ({ page }) => {
  await signIn(page, DEV);
  const title = `Too big ${Date.now()}`;
  const track = await adminCreateTrack(DEV, title);
  const ws = workspaceOf(track.id);
  const limit = adminSql(`select storage_limit_bytes from public.workspaces where id = '${ws}'`);
  // 100 KB of room: a 1-second WAV (~176 KB) doesn't fit.
  adminSql(`update public.workspaces set storage_limit_bytes = private.storage_used(id) + 102400 where id = '${ws}'`);
  try {
    const before = uploadRows(ws);
    await page.goto(`/projects/${track.project_id}`);
    await uploadNextVersion(page, 1, { name: "too big.wav", mimeType: "audio/wav", buffer: wav(1) }, title);
    await expect(page.getByText(/^Not enough room: this file is \d+ KB and your studio has 100 KB left of its /)).toBeVisible();
    expect(uploadRows(ws)).toBe(before);

    // The raw API, past the app's early check: reserve_storage itself refuses, with the bytes left.
    const key = `${ws}/${track.id}/v1-${crypto.randomUUID()}.wav`;
    const r = await userRpc(page, "reserve_storage", { p_items: [{ key, size: 102401 }] });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: "MX507", message: "Not enough room", details: "102400" });
    expect(uploadRows(ws)).toBe(before);

  } finally {
    adminSql(`update public.workspaces set storage_limit_bytes = ${limit} where id = '${ws}'`);
  }
});

test("a nearly full studio is told on Projects, and its Storage card on Profile says Full", async ({ page }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Full ${Date.now()}`);
  const ws = workspaceOf(track.id);
  const limit = adminSql(`select storage_limit_bytes from public.workspaces where id = '${ws}'`);
  // A held upload (not due to the worker) fills the studio to 100 KB short of 20 GB.
  const key = `${ws}/${track.id}/v1-${crypto.randomUUID()}.wav`;
  adminSql(`update public.workspaces set storage_limit_bytes = 21474836480 where id = '${ws}'`);
  adminSql(
    `insert into private.storage_pending (object_key, workspace_id, size_bytes, reason, check_after) ` +
      `values ('${key}', '${ws}', 21474836480 - 102400 - private.storage_used('${ws}'), 'upload', now() + interval '1 day')`,
  );
  try {
    await page.goto("/projects");
    await expect(page.getByRole("status").filter({ hasText: /^Your studio has 100 KB of its 20 GB left\./ })).toBeVisible();
    await page.getByRole("link", { name: "Storage", exact: true }).click();
    const card = page.getByRole("region", { name: "Storage" });
    await expect(card.getByText("Full", { exact: true })).toBeVisible();
    await expect(card.getByText("20 GB of 20 GB used")).toBeVisible();
    await expect(card.getByText("100 KB left")).toBeVisible();
  } finally {
    adminSql(`delete from private.storage_pending where object_key = '${key}'`);
    adminSql(`update public.workspaces set storage_limit_bytes = ${limit} where id = '${ws}'`);
  }
});

test("a cancelled upload frees its room at once, and one never finished at the worker's check", async ({ page, request }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Abandoned ${Date.now()}`);
  const ws = workspaceOf(track.id);
  const start = used(ws);

  // Cancel (RG 2026-12-08): the room comes back at once; a late finish or re-sign is refused.
  const cancelled = `${ws}/${track.id}/v1-${crypto.randomUUID()}.wav`;
  expect((await userRpc(page, "reserve_storage", { p_items: [{ key: cancelled, size: 5000 }] })).status).toBe(204);
  expect(used(ws)).toBe(start + 5000);
  expect((await userRpc(page, "cancel_upload", { p_keys: [cancelled] })).status).toBe(204);
  expect(used(ws)).toBe(start);
  expect((await userRpc(page, "reserve_storage", { p_items: [{ key: cancelled, size: 5000 }] })).body).toMatchObject({ code: "MX410" });

  // Never finished nor cancelled (the tab closed): two hours later, as far as the ledger knows, the worker checks it.
  const key = `${ws}/${track.id}/v1-${crypto.randomUUID()}.wav`;
  expect((await userRpc(page, "reserve_storage", { p_items: [{ key, size: 5000 }] })).status).toBe(204);
  expect(used(ws)).toBe(start + 5000);
  adminSql(`update private.storage_pending set check_after = now() - interval '1 second' where object_key = '${key}'`);
  const poke = await request.post("/api/audio/work", { headers: { "x-audio-worker-key": "local-dev-audio-worker-key" } });
  expect(poke.status()).toBe(202);
  await expect
    .poll(() => adminSql(`select reason || ' ' || (check_after > now() + interval '23 hours') from private.storage_pending where object_key = '${key}'`), {
      timeout: 15_000,
    })
    .toBe("delete true");
  // It stops counting (a second pass a day later catches a PUT that landed late); a late finish or re-sign is refused.
  expect(used(ws)).toBe(start);
  const again = await userRpc(page, "reserve_storage", { p_items: [{ key, size: 5000 }] });
  expect(again.body).toMatchObject({ code: "MX410" });
  adminSql(`delete from private.storage_pending where object_key in ('${key}', '${cancelled}')`);
});
