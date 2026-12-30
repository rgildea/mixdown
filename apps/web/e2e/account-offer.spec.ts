import { expect, test, type Page } from "@playwright/test";
import { askForCodeIn, newAddress, registerElsewhere, typeCodeIn } from "./client-code";
import { clientPage, engineerShares } from "./share";
import { postAs, sharedAlbum } from "./returning-client";
import { adminSql, sessionUserId } from "./tamper";

// Two more ways into a client account (#1008, ADR 0034 points 10, 11, 17 and 19): the card after a review, and the dialog
// at the name field. The landing's own way in, and the account itself, are in client-account.spec.ts.
test.describe.configure({ mode: "parallel" });

const card = (page: Page) => page.getByRole("region", { name: "Listener account" });
const updatesLine = (page: Page) => page.getByRole("region", { name: "Email updates" });
const account = (page: Page) => page.getByRole("banner").getByRole("button", { name: /your account/ });
const addresses = (projectId: string) =>
  adminSql(`select coalesce(string_agg(notify_email, ','), '') from public.project_access where project_id = '${projectId}'`);

/** Approves the open track in the player and sends the review from the bar. */
async function sendReview(page: Page, name?: string) {
  await page.getByRole("group", { name: /^Your review of/ }).getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Submit review" }).click();
  const dialog = page.getByRole("dialog", { name: "Send your review?" });
  if (name) await dialog.getByLabel("Your name").fill(name);
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(dialog).toBeHidden();
}

test("after a review a guest registers from the card: the review stays theirs, and no emails are turned on", async ({ page, browser }) => {
  const { projectId, ctx, client } = await sharedAlbum(page, browser);
  const guest = await sessionUserId(ctx);
  await expect(updatesLine(client)).toBeVisible();
  await expect(card(client)).toHaveCount(0);
  await sendReview(client, "J.M.");

  await expect(card(client)).toContainText("Coming back on another device?");
  await expect(updatesLine(client)).toHaveCount(0); // the page asks one thing
  await expect(card(client)).toContainText("Your engineer sees your address only if you ask for those emails.");
  await expect(card(client).getByRole("checkbox")).not.toBeChecked();
  await expect(card(client).getByLabel("Your email")).not.toBeFocused();
  const email = newAddress();
  const code = await askForCodeIn(card(client), email);
  await client.reload(); // as when a phone drops the page while they're in the mail app
  await typeCodeIn(card(client), code);

  await expect(card(client).getByRole("heading", { name: "You're signed in" })).toBeFocused();
  await expect(account(client)).toContainText("J.M.");
  await expect(updatesLine(client)).toContainText("Want an email when there's a new version");
  expect(await sessionUserId(ctx)).toBe(guest);
  expect(adminSql(`select actor_id from public.review_submissions where project_id = '${projectId}'`)).toBe(guest);
  expect(adminSql(`select email from auth.users where id = '${guest}'`)).toBe(email);
  expect(addresses(projectId)).toBe("");
  await expect(client.getByTestId("my-verdict")).toContainText("Approved");
  await ctx.close();
});

test("a client with an account signs in from the card: the review moves to it, with the emails they ticked", async ({ page, browser }) => {
  test.slow(); // three browsers
  const { projectId, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const email = newAddress();
  await registerElsewhere(browser, sharePath, email);
  const id = adminSql(`select id from auth.users where email = '${email}'`);
  await sendReview(client, "J.M.");
  expect(adminSql(`select actor_id from public.review_submissions where project_id = '${projectId}'`)).not.toBe(id);

  await card(client).getByRole("checkbox", { name: "Also email me about new versions and when my files are ready" }).check();
  const code = await askForCodeIn(card(client), email);
  expect(addresses(projectId), "nothing before the code").toBe("");
  await typeCodeIn(card(client), code);
  await expect(card(client)).toContainText("You're signed in");
  await expect(updatesLine(client)).toContainText(`At ${email}.`);
  await expect(account(client)).toBeVisible();
  expect(await sessionUserId(ctx)).toBe(id);
  expect(adminSql(`select actor_id from public.review_submissions where project_id = '${projectId}'`)).toBe(id);
  expect(addresses(projectId)).toBe(email);

  // Signed in, another review asks nothing.
  await client.reload();
  await client.getByRole("link", { name: /^Glasshouse/ }).click();
  await client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Change" }).click();
  await sendReview(client);
  await expect(updatesLine(client)).toContainText(`At ${email}.`);
  await expect(card(client)).toHaveCount(0);
  await ctx.close();
});

test("a code asked for on one project's card, typed on another's link, turns on the first one's emails only", async ({ page, browser }) => {
  test.slow(); // three browsers
  const { projectId, ctx, client } = await sharedAlbum(page, browser);
  const { projectId: otherId, sharePath: other, ctx: otherCtx } = await sharedAlbum(page, browser);
  await otherCtx.close();
  await client.goto(other);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${otherId}`));
  await client.goto(`/review/${projectId}`);
  await sendReview(client, "J.M.");
  await card(client).getByRole("checkbox").check();
  const email = newAddress();
  const code = await askForCodeIn(card(client), email);

  await client.goto(`/review/${otherId}`);
  await expect(updatesLine(client)).toBeVisible();
  await expect(card(client)).toHaveCount(0);
  await client.goto(other);
  await typeCodeIn(client, code);
  await expect(account(client)).toBeVisible();
  expect(addresses(projectId)).toBe(email);
  expect(addresses(otherId)).toBe("");
  await ctx.close();
});

test("Not now closes the card for good on that project", async ({ page, browser }) => {
  const { ctx, client } = await sharedAlbum(page, browser);
  await sendReview(client, "J.M.");
  await card(client).getByRole("button", { name: "Not now" }).click();
  await expect(card(client)).toHaveCount(0);
  await expect(updatesLine(client)).toContainText("Want an email when there's a new version");
  await expect(updatesLine(client).locator("..")).toBeFocused();

  await client.reload();
  await client.getByRole("link", { name: /^Glasshouse/ }).click();
  await client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Change" }).click();
  await sendReview(client);
  await expect(client.getByTestId("review-sent")).toBeVisible();
  await expect(updatesLine(client)).toBeVisible();
  await expect(card(client)).toHaveCount(0);
  await ctx.close();
});

test("signing in from the name field keeps the comment and its time, and posts it under the account's name", async ({ page, browser }) => {
  test.slow(); // three browsers and an upload
  const { trackUrl, projectId, sharePath } = await engineerShares(page, `Name field ${Date.now()}`);
  const track = new URL(trackUrl, "http://x").searchParams.get("track")!;
  const email = newAddress();
  await registerElsewhere(browser, sharePath, email);
  const id = adminSql(`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"display_name": "J.M."}' where email = '${email}' returning id`).split("\n")[0];

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  const wave = client.getByTestId("waveform");
  await expect(wave).toHaveAttribute("data-ready", "true");
  const box = (await wave.boundingBox())!;
  await client.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await client.mouse.down();
  await client.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 8 });
  await client.mouse.up();
  const text = client.getByLabel("Comment", { exact: true });
  await text.fill("Snare up a touch");
  const time = await client.getByTestId("draft-time").textContent();
  expect(time).toMatch(/0:0\d–0:0\d/);

  // By keyboard: in, out with Escape, and in again. The comment stays.
  const signIn = client.getByRole("form", { name: "New comment" }).getByRole("button", { name: "Sign in" });
  await signIn.focus();
  await client.keyboard.press("Enter");
  const dialog = client.getByRole("dialog"); // named after the step it's on
  await expect(dialog.getByLabel("Your email")).toBeFocused();
  await client.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(signIn).toBeFocused();
  await expect(text).toHaveValue("Snare up a touch");
  await client.keyboard.press("Enter");
  await expect(dialog.getByLabel("Your email")).toBeFocused();
  // Closed and opened again before the browser has reported the close, as a quick Escape and Enter can: not left empty.
  await signIn.evaluate((button: HTMLElement) => {
    document.querySelector<HTMLDialogElement>("dialog[open]")!.close();
    button.click();
  });
  await expect(dialog.getByLabel("Your email")).toBeFocused();
  const code = await askForCodeIn(dialog, email);
  await client.keyboard.type(code);
  await client.keyboard.press("Enter");

  await expect(client.getByRole("dialog")).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Snare up a touch");
  await expect(client.getByTestId("draft-time")).toHaveText(time!);
  await expect(client.getByText("Posting as J.M.")).toBeVisible();
  await expect(signIn).toHaveCount(0);
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(client.getByRole("region", { name: "Comments" })).toContainText("Snare up a touch");
  expect(adminSql(`select author_name || ':' || author_user_id || ':' || (end_ms > at_ms) from public.comments where track_id = '${track}'`)).toBe(`J.M.:${id}:true`);
  expect(adminSql(`select user_id from public.project_access where project_id = '${projectId}' and user_id = '${id}'`)).toBe(id);
  await ctx.close();
});

test("Try again counts a first try that worked, and says so plainly when it's too late", async ({ page, browser }) => {
  test.slow(); // four browsers
  const { tracks, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const email = newAddress();
  await registerElsewhere(browser, sharePath, email);
  const id = adminSql(`select id from auth.users where email = '${email}'`);
  const guest = await sessionUserId(ctx);
  const first = await postAs(client, "J.M.", tracks[0], "Snare up a touch");

  // The first try works, but its answer never arrives.
  await sendReview(client, "J.M.");
  await client.route("**/rpc/finish_guest_handoff", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await typeCodeIn(card(client), await askForCodeIn(card(client), email));
  await expect(card(client).getByRole("heading", { name: "You're signed in" })).toBeFocused();
  await expect(card(client)).toContainText("We couldn't bring along what you did here");
  expect(adminSql(`select author_user_id from public.comments where id = '${first}'`)).toBe(id);
  await card(client).getByRole("button", { name: "Try again" }).click();
  await expect(account(client)).toBeVisible();
  await expect(card(client)).toContainText("On another device, open the link you were sent");
  expect(guest).not.toBe(id);
  await ctx.close();

  // Another device: the first try fails, and the second comes after the 24 hours.
  const { ctx: phoneCtx, page: phone } = await clientPage(browser);
  await phone.goto(sharePath);
  await phone.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(phone).toHaveURL(/\/review\//);
  const phoneGuest = await sessionUserId(phoneCtx);
  const second = await postAs(phone, "J.M.", tracks[0], "Bass down");
  await phone.goto(sharePath);
  await phone.getByRole("button", { name: "Sign in or sign up for a free listener account" }).click();
  await phone.waitForTimeout(1_100); // Supabase allows one email a second per user on the local stack
  const code = await askForCodeIn(phone, email);
  await phone.route("**/rpc/finish_guest_handoff", (route) => route.abort(), { times: 1 });
  await typeCodeIn(phone, code);
  await expect(phone.getByRole("button", { name: "Try again" })).toBeVisible();
  adminSql(`update private.guest_handoffs set expires_at = now() where guest_id = '${phoneGuest}'`);
  await phone.getByRole("button", { name: "Try again" }).click();
  await expect(phone.getByText("can't come along any more")).toBeVisible();
  await expect(phone.getByRole("heading", { name: "You're signed in" })).toBeFocused();
  await expect(phone.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(account(phone)).toHaveCount(0);
  await phone.getByRole("button", { name: "Go on" }).click();
  await expect(account(phone)).toBeVisible();
  expect(adminSql(`select author_user_id from public.comments where id = '${second}'`)).toBe(phoneGuest);
  expect(adminSql(`select count(*) from public.comments where author_user_id = '${id}' and track_id = '${tracks[0]}'`)).toBe("1");
  await phoneCtx.close();
});

test("a secret that another tab replaced says at once that the work can't come along", async ({ page, browser }) => {
  test.slow(); // three browsers
  const { sharePath, ctx, client } = await sharedAlbum(page, browser);
  const email = newAddress();
  await registerElsewhere(browser, sharePath, email);
  const guest = await sessionUserId(ctx);
  await sendReview(client, "J.M.");
  const code = await askForCodeIn(card(client), email);
  // The other tab asks between this one's code being checked and its secret being handed back.
  await client.route("**/rpc/finish_guest_handoff", async (route) => {
    adminSql(`update private.guest_handoffs set secret_hash = extensions.gen_random_bytes(32) where guest_id = '${guest}'`);
    await route.continue();
  }, { times: 1 });
  await typeCodeIn(card(client), code);
  await expect(card(client)).toContainText("can't come along any more");
  await expect(card(client).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(card(client).getByRole("button", { name: "Go on" })).toBeVisible();
  await ctx.close();
});
