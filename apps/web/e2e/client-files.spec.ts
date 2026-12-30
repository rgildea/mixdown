import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { signIn } from "./mailpit";
import { CLIENT_MIX, clientPage, engineerShares } from "./share";
import { adminAddTrack, adminAddVersion, adminSql, sessionRpc, sessionUserId } from "./tamper";
import { DEV, DEV2 } from "./users";

// The client's Files card on the review link (#359, ADR 0025, mockup approved in PR #545; since #583, flow review #541
// option A): nothing before release; "Your files are ready" leading the page, each file downloading exactly what was
// released under its file name and logged, and the player's own Download gone (one way to download); the review folded
// to one line; the link's landing saying the files are out, only to a session with a grant; "ready once paid" with no
// downloads; one line once withdrawn. The version route of a delivered version goes through the same check and log.
// The refusals' edge cases are pgTAP's (client_delivery.test.sql, client_released_files.test.sql); here, one tamper
// test that the route itself refuses an unpaid delivery and another studio, whatever the page shows, and that only the
// studio can mark it paid (#94), which unlocks it until marked unpaid again.

const files = (page: Page) => page.getByRole("region", { name: "Files" });

async function clientOpens(browser: Browser, sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

/** The studio releases the project's files from the release page (#103), with the payment choice given. */
async function release(page: Page, projectUrl: string, payment: RegExp) {
  await page.goto(`${projectUrl}/delivery`);
  await page.getByRole("radio", { name: payment }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
}

const clientUser = async (p: Page) => (await sessionUserId(p.context()))!;
const downloads = (projectId: string) => adminSql(`select count(*) from public.delivery_downloads where project_id = '${projectId}'`);

test("a client sees nothing before release, downloads a released file, and sees it withdrawn (#359, #583)", async ({ page, browser }) => {
  test.slow(); // three sessions and several page loads
  const title = `Files ${Date.now()}`;
  const { sharePath, projectUrl, projectId } = await engineerShares(page, title);
  const { ctx, client } = await clientOpens(browser, sharePath);
  await expect(client.getByRole("region", { name: "Mix" })).toBeVisible();
  await expect(files(client)).toHaveCount(0);
  // The client approves before release, in the player; the bar sends (#624).
  const review = client.getByRole("region", { name: "Your review", exact: true });
  await client.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await review.getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByLabel("Your name").fill("J.M.");
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(review.getByText("Review sent")).toBeVisible();

  await release(page, projectUrl, /Free download/);
  await client.reload();
  await expect(files(client).getByRole("heading", { name: "Your files are ready" })).toBeVisible();
  await expect(files(client)).toContainText("Released");
  await expect(files(client)).toContainText("1 track,");
  // What the file is, read from its header at upload (#946).
  await expect(files(client).getByTestId("file-info")).toHaveText("WAV · 44.1 kHz · 16-bit · Stereo");
  // A single's Download is in the card: no line pointing to rows (#929).
  await expect(files(client).getByText("from its row below")).toHaveCount(0);
  // The card leads the page: above the player, outside its pane.
  const cardBox = (await files(client).boundingBox())!;
  const mixBox = (await client.getByRole("region", { name: "Mix" }).boundingBox())!;
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(mixBox.y);
  await expect(client.getByTestId("panes").getByRole("region", { name: "Files" })).toHaveCount(0);
  // The review stays one line in the bar, which opens again (#624, review C3; folded after release, #583).
  await expect(review.getByTestId("review-sent")).toContainText("as J.M.");
  await review.getByRole("button", { name: "Change" }).click();
  await expect(review.getByRole("button", { name: "Submit review" })).toBeVisible();
  // One way to download: the player's own Download goes.
  await expect(client.getByRole("region", { name: "Mix" }).getByTestId("download")).toHaveCount(0);
  const button = files(client).getByRole("button", { name: `Download ${CLIENT_MIX.name}` });
  const saved = client.waitForEvent("download");
  await button.click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe(CLIENT_MIX.name);
  expect((await readFile((await file.path())!)).equals(CLIENT_MIX.buffer)).toBe(true); // byte for byte
  expect(downloads(projectId)).toBe("1");
  // The version route of the same (delivered, current) version goes through the delivery too. The client's second
  // save within a minute adds no row (one per user and file a minute)…
  const mix = client.getByRole("region", { name: "Mix" });
  const versionId = await mix.getAttribute("data-version-id");
  expect((await client.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);
  expect(downloads(projectId)).toBe("1");
  // …so the studio's own player download proves the version route logs: a new row, under the member.
  expect((await page.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);
  expect(downloads(projectId)).toBe("2");
  expect(adminSql(`select count(*) from public.delivery_downloads where project_id = '${projectId}' and user_id <> '${await clientUser(client)}'`)).toBe("1");

  // The link knows the files are out (#583), for this client's session only: a fresh browser (no cookies, like a link
  // preview) gets the first-visit landing.
  await client.goto(sharePath);
  const projectTitle = adminSql(`select title from public.projects where id = '${projectId}'`);
  await expect(client.getByRole("heading", { level: 1, name: `Your files for ${projectTitle} are ready` })).toBeVisible();
  await expect(client.getByText(/released 1 file \(.+\) on \w{3} \d{1,2}\./)).toBeVisible();
  const stranger = await browser.newContext();
  const fresh = await stranger.newPage();
  await fresh.goto(sharePath);
  await expect(fresh.getByRole("heading", { level: 1 })).toHaveText(/shared with you$/);
  // It names the project, as any link without a password does (#701 C1), but not that the files are out.
  await expect(fresh.getByTestId("shared-project")).toContainText(projectTitle);
  await expect(fresh.getByText(/are ready/)).toHaveCount(0);
  await stranger.close();
  await client.getByRole("link", { name: "Open your files" }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}$`));

  await page.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByRole("dialog", { name: /Withdraw the delivery/ }).getByRole("button", { name: "Withdraw delivery" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  await client.reload();
  await expect(files(client)).toContainText("withdrew the files on");
  await expect(files(client).getByRole("button")).toHaveCount(0);
  // Withdrawn: the landing is the returning client's welcome again (#619).
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: /^Welcome back to / })).toBeVisible();
  await ctx.close();
});

test("on an album, each track downloads from its row in the track list, once (#603)", async ({ page, browser }) => {
  test.slow(); // two sessions and a release
  const title = `Album files ${Date.now()}`;
  const { sharePath, projectUrl, projectId } = await engineerShares(page, title);
  await adminAddVersion(DEV, await adminAddTrack(DEV, projectId, "Coda"), 1);
  const { ctx, client } = await clientOpens(browser, sharePath);
  const sheet = client.getByRole("table", { name: "Tracks" });
  // Before release: no FILE column.
  await expect(sheet.getByRole("columnheader", { name: "FILE" })).toHaveCount(0);

  await release(page, projectUrl, /Free download/);
  await client.reload();
  // The card leads with Download all, but lists no track: each track's file is in its own row, once.
  await expect(files(client).getByRole("heading", { name: "Your files are ready" })).toBeVisible();
  await expect(files(client).getByRole("listitem")).toHaveCount(0);
  await expect(sheet.getByRole("columnheader", { name: "FILE" })).toBeVisible();
  // No review sent: after release the bar folds to one line until the client opens it (#583, #624).
  const review = client.getByRole("region", { name: "Your review", exact: true });
  await expect(review.getByTestId("review-folded")).toHaveText("You haven't sent a review of these mixes.");
  await expect(review.getByRole("button", { name: "Submit review" })).toHaveCount(0);
  await review.getByRole("button", { name: "Review the mixes" }).click();
  await expect(review.getByRole("button", { name: "Submit review" })).toBeVisible();
  const row = sheet.getByRole("row", { name: title, exact: true });
  await expect(sheet.getByRole("button", { name: /^Download / })).toHaveCount(2);
  const saved = client.waitForEvent("download");
  await row.getByRole("button", { name: `Download ${CLIENT_MIX.name}` }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe(CLIENT_MIX.name);
  expect((await readFile((await file.path())!)).equals(CLIENT_MIX.buffer)).toBe(true); // byte for byte
  await expect.poll(() => downloads(projectId)).toBe("1");

  // A phone has no Download all, so the card links down to the rows (#929); a computer doesn't need the line.
  const toRows = files(client).getByRole("link", { name: "Download each track from its row below" });
  await expect(toRows).toBeHidden();
  await client.setViewportSize({ width: 390, height: 844 });
  await client.goto(client.url()); // back at the top: the download above scrolled to its row
  await expect(sheet).not.toBeInViewport();
  await toRows.click();
  await expect(row.getByRole("button", { name: `Download ${CLIENT_MIX.name}` })).toBeInViewport();

  // While the files wait for payment the rows have padlocks, so the line is gone (#929).
  adminSql(`update public.deliveries set payment = 'required' where project_id = '${projectId}'`);
  await client.reload();
  await expect(files(client).getByRole("heading", { name: "Your files are ready once paid" })).toBeVisible();
  await expect(toRows).toHaveCount(0);
  await ctx.close();
});

test("tamper: the route refuses a file until the studio marks it paid, and to another studio (#359, #94)", async ({ page, browser }) => {
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Files paid ${Date.now()}`);
  await release(page, projectUrl, /Require payment/);
  // The Projects list says how far the project has gone (#697, #229): waiting for payment, then (below) delivered.
  const listed = page
    .getByRole("table", { name: "Projects" })
    .getByRole("row")
    .filter({ has: page.locator(`a[href="/projects/${projectId}"]`) });
  await page.goto("/projects");
  await expect(listed.getByTestId("stage").first()).toHaveText("Waiting for payment");
  const { ctx, client } = await clientOpens(browser, sharePath);
  // The page lists the files with a lock and no Download, and the words wait on payment, not on a release (#583)…
  await expect(files(client).getByRole("heading", { name: "Your files are ready once paid" })).toBeVisible();
  await expect(files(client).getByRole("img", { name: "Locked until paid" })).toHaveCount(1);
  // …the only button tells the studio they've paid (#728)…
  await expect(files(client).getByRole("button")).toHaveText(["I've paid"]);

  // …and the route refuses the file anyway, logging nothing.
  const item = adminSql(
    `select i.id from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
     where d.project_id = '${projectId}' and d.withdrawn_at is null and d.replaced_by is null`,
  );
  const url = `/api/deliveries/items/${item}/download`;
  const unpaid = await client.request.get(url);
  expect(unpaid.status()).toBe(409);
  expect(await unpaid.json()).toEqual({ error: "These files unlock once the studio marks your payment as received." });
  // The player's Download of the delivered (current) version is held the same way (ADR 0025).
  const versionId = await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id");
  const viaPlayer = await client.request.get(`/api/versions/${versionId}/download`);
  expect(viaPlayer.status()).toBe(409);
  expect(await viaPlayer.json()).toEqual({ error: "These files unlock once the studio marks your payment as received." });
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect((await other.request.get(url)).status()).toBe(404);
  expect(downloads(projectId)).toBe("0");

  // The client can't mark it paid themselves through the raw API (#94): only a studio member can.
  const deliveryId = adminSql(`select id from public.deliveries where project_id = '${projectId}' and withdrawn_at is null and replaced_by is null`);
  const self = await sessionRpc(await client.context().cookies(), "mark_delivery_paid", { p_delivery_id: deliveryId, p_paid: true });
  expect(self.body?.code).toBe("42501");
  expect(adminSql(`select paid_at is null from public.deliveries where id = '${deliveryId}'`)).toBe("t");

  // Positive control: the studio marks it paid (#94), and the same request signs, and is logged.
  await page.goto(projectUrl);
  // The stage line says Waiting for payment, with the way to the Delivery page in words (#933, #229). On a phone the header row wraps,
  // nothing scrolls sideways, and the link and ⋯ show.
  const toDelivery = page.getByRole("link", { name: "Mark as paid or withdraw", exact: true });
  const size = page.viewportSize()!;
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(toDelivery).toBeInViewport();
    await expect(page.getByRole("button", { name: "Project actions" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize(size);
  await expect(page.getByRole("link", { name: /^Waiting for payment/ })).toHaveCount(0);
  await toDelivery.click();
  await page.getByTestId("delivery-payment").getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.getByTestId("delivery-payment")).toContainText("Marked paid");
  await page.goto("/projects");
  await expect(listed.getByTestId("stage").first()).toHaveText("Delivered");
  await page.goBack();
  await client.reload();
  await expect(files(client)).not.toContainText("once paid");
  await expect(files(client).getByRole("button", { name: `Download ${CLIENT_MIX.name}` })).toBeVisible();
  const paid = await client.request.get(url);
  expect(paid.status()).toBe(200);
  expect((await paid.json()).url).toMatch(/^http:\/\/127\.0\.0\.1:55340\//);
  expect((await other.request.get(url)).status()).toBe(404);
  expect(downloads(projectId)).toBe("1");
  expect((await client.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);

  // Marked unpaid again: locked again.
  await page.getByRole("button", { name: "Mark as unpaid…" }).click();
  await page.getByRole("dialog", { name: /as unpaid\?/ }).getByRole("button", { name: "Mark as unpaid" }).click();
  await expect(page.getByTestId("delivery-payment")).toContainText("Waiting for payment");
  expect((await client.request.get(url)).status()).toBe(409);
  expect(adminSql(`select string_agg(paid::text, ',' order by marked_at) from public.delivery_payments where delivery_id = '${deliveryId}'`)).toBe("true,false");
  await other.close();
  await ctx.close();
});

test("I've paid tells the studio and unlocks nothing; the studio clears it or marks it paid (#728)", async ({ page, browser }) => {
  test.slow(); // three sessions and several page loads
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Says paid ${Date.now()}`);
  await release(page, projectUrl, /Require payment/);
  const { ctx, client } = await clientOpens(browser, sharePath);
  const deliveryId = adminSql(`select id from public.deliveries where project_id = '${projectId}' and withdrawn_at is null and replaced_by is null`);
  const item = adminSql(`select id from public.delivery_items where delivery_id = '${deliveryId}'`);
  const claimed = () => adminSql(`select payment_claimed_at is not null from public.deliveries where id = '${deliveryId}'`);
  const emails = () => adminSql(`select count(*) from private.email_outbox where kind = 'payment_claimed' and project_id = '${projectId}'`);
  const members = adminSql(`select count(*) from public.workspace_members m join public.projects p on p.workspace_id = m.workspace_id where p.id = '${projectId}'`);

  // Another studio's member, with no link to this project, can't claim it through the raw API.
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect((await sessionRpc(await other.context().cookies(), "claim_delivery_paid", { p_delivery_id: deliveryId })).body?.code).toBe("42501");
  expect(claimed()).toBe("f");
  await other.close();

  // The client says so by keyboard: the card says the studio was told, and keeps the focus.
  await files(client).getByRole("button", { name: "I've paid" }).focus();
  await client.keyboard.press("Enter");
  const told = files(client).getByTestId("payment-claimed");
  await expect(told).toContainText("that you've paid");
  await expect(told).toBeFocused();
  await expect(files(client).getByRole("button")).toHaveCount(0);
  expect(emails()).toBe(members);

  // Nothing unlocked, and saying it again through the raw API adds no email.
  expect((await client.request.get(`/api/deliveries/items/${item}/download`)).status()).toBe(409);
  expect((await sessionRpc(await client.context().cookies(), "claim_delivery_paid", { p_delivery_id: deliveryId })).body?.code).toBeUndefined();
  expect(emails()).toBe(members);
  // The client can't clear it: that's the studio's answer.
  expect((await sessionRpc(await client.context().cookies(), "clear_payment_claim", { p_delivery_id: deliveryId })).body?.code).toBe("42501");
  expect(claimed()).toBe("t");

  // The studio sees it on the list, the project and the Delivery page.
  await page.goto("/projects");
  const row = page.getByRole("table", { name: "Projects" }).getByRole("row").filter({ has: page.locator(`a[href="/projects/${projectId}"]`) });
  await expect(row.getByRole("cell").nth(1)).toHaveText("Waiting for paymentNext: check the payment · client says they’ve paid");
  await page.goto(projectUrl);
  await expect(page.getByTestId("stage-line")).toHaveText("Waiting for paymentYour turn: your client says they’ve paid. Mark as paid or withdraw");
  await page.goto(`${projectUrl}/delivery`);
  const payment = page.getByTestId("delivery-payment");
  await expect(payment).toContainText("says they've paid");

  // Payment hasn't arrived: back to waiting, and the client can say it again.
  await payment.getByRole("button", { name: "Payment hasn't arrived" }).click();
  await expect(payment).not.toContainText("says they've paid");
  await expect(payment.getByRole("button", { name: "Mark as paid" })).toBeFocused();
  await client.reload();
  await files(client).getByRole("button", { name: "I've paid" }).click();
  await expect(told).toBeVisible();

  // Mark as paid answers it, and the files open.
  await page.reload();
  await payment.getByRole("button", { name: "Mark as paid" }).click();
  await expect(payment).toContainText("Marked paid");
  expect(claimed()).toBe("f");
  await client.reload();
  await expect(files(client).getByRole("heading", { name: "Your files are ready" })).toBeVisible();
  await ctx.close();
});
