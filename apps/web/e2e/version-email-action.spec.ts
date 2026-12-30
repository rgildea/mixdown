import { expect, test } from "@playwright/test";
import { clientPage, engineerShares } from "./share";
import { adminSql, captureAction, expectOriginRefused, replayAction } from "./tamper";

// The client's new-version email (#262) is the setVersionEmail Server Action (ADR 0022, #413). Tamper: the action is
// public, so the server must refuse what the card never sends. set_version_email decides who may (a live grant only;
// pgTAP covers the cap and the other rules); the end-to-end emails are in client-version-email.serial.spec.ts.

const addressOf = (projectId: string) =>
  adminSql(`select coalesce(string_agg(notify_email, ','), '') from public.project_access where project_id = '${projectId}'`);

test("a studio member, a cross-site request and a bad address can't set a client's new-version email", async ({ page, browser }) => {
  const { projectId, sharePath } = await engineerShares(page, `Email action ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const card = client.getByRole("region", { name: "Email updates" });
  await card.getByRole("button", { name: "Email me" }).click(); // opens the field (#465)
  await card.getByLabel("Email for new versions and files").fill("captured@example.test");
  // The client's Email me, captured (never sent), to replay with other sessions and arguments.
  const call = await captureAction(client, () => card.getByRole("button", { name: "Email me" }).click());
  const set = async (request: typeof client.request, email: unknown) => {
    const r = (await replayAction(request, call, [{ projectId, email }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  // The studio has no grant on its own project: set_version_email refuses it.
  expect(await set(page.request, "studio@example.test")).toBe("This link no longer works. Ask the engineer for a new one.");
  await expectOriginRefused(client.request, call, [{ projectId, email: "cross@example.test" }]);
  expect(await set(client.request, "not an address")).toBe("Enter an email address like name@example.com.");
  expect(await set(client.request, 42)).toBe("Enter an email address like name@example.com.");
  expect(addressOf(projectId)).toBe("");

  // The client's own call works, and the refreshed page shows the address.
  expect(await set(client.request, "c.s@example.test")).toBe("ok");
  expect(addressOf(projectId)).toBe("c.s@example.test");
  await client.reload();
  await expect(card).toContainText("At c.s@example.test.");
  await ctx.close();
});
