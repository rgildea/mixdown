import { expect, test, type Page } from "@playwright/test";
import { clearSentEmails, messagesTo, newCode, requestMagicLink } from "./mailpit";
import { postAs, reviewAs, sharedAlbum } from "./returning-client";
import { clientPage } from "./share";
import { adminInviteAndCreate, adminSql, adminUserExists, sessionUserId, userRpc } from "./tamper";

// Client accounts (#434, ADR 0034): register or sign in on a link's landing with an emailed code, sign out, delete.
// Attacks on the raw API are in client-account-api.spec.ts.
test.describe.configure({ mode: "parallel" });

const newAddress = () => `client-${crypto.randomUUID()}@example.test`;

/** On a link's landing: Sign in, the address, and the code step with the emailed code. Returns the code. */
async function askForCode(page: Page, sharePath: string, email: string) {
  const seen = new Set((await messagesTo(email)).map((m) => m.ID));
  clearSentEmails();
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Sign in or sign up for a free listener account" }).click();
  await page.getByLabel("Your email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("heading", { name: "Type the code we sent" })).toBeVisible();
  await expect(page.getByLabel("Code")).toBeFocused();
  return newCode(email, seen);
}

async function typeCode(page: Page, email: string, code: string) {
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: /account/i })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  expect(adminSql(`select count(*) from auth.users where email = '${email}' and not is_anonymous`)).toBe("1");
}

test("a guest registers with a code and stays the same person; a second device signs in to them", async ({ page, browser }) => {
  test.slow(); // three browsers
  const { projectId, tracks, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const guest = await sessionUserId(ctx);
  const comment = await postAs(client, "J.M.", tracks[0], "Snare up a touch");
  await reviewAs(client, projectId, { [tracks[0]]: "approve" });
  const email = newAddress();
  await typeCode(client, email, await askForCode(client, sharePath, email));
  expect(await sessionUserId(ctx)).toBe(guest);
  expect(adminSql(`select count(*) from public.workspace_members where user_id = '${guest}'`)).toBe("0");
  expect(adminSql(`select encrypted_password from auth.users where id = '${guest}'`)).toBe("");

  // Engineers' pages are still closed to them.
  await client.goto("/projects");
  await expect(client).toHaveURL(/\/login/);

  // Another device: the same steps sign in, and the comment and the approval are theirs to change.
  const { ctx: phoneCtx, page: phone } = await clientPage(browser);
  const code = await askForCode(phone, sharePath, email);
  expect(await sessionUserId(phoneCtx), "asking makes no guest when the address has an account").toBeNull();
  await typeCode(phone, email, code);
  expect(await sessionUserId(phoneCtx)).toBe(guest);
  await phone.getByRole("link", { name: "Open", exact: true }).click();
  await expect(phone).toHaveURL(new RegExp(`/review/${projectId}`));
  await phone.goto(`/review/${projectId}?track=${tracks[0]}`);
  const mine = phone.locator(`[data-comment-id="${comment}"]`);
  await expect(mine).toContainText("Snare up a touch");
  await mine.getByRole("button", { name: "Edit" }).click();
  await mine.getByRole("textbox").fill("Snare up 1 dB");
  await mine.getByRole("button", { name: "Save" }).click();
  await expect(mine).toContainText("Snare up 1 dB");
  await expect(phone.getByTestId("my-verdict")).toContainText("Approved");
  const approval = adminSql(`select id from public.review_actions where track_id = '${tracks[0]}'`);
  expect((await userRpc(phone, "withdraw_approval", { p_action_id: approval })).status).toBe(200);
  expect(adminSql(`select string_agg(action || ':' || (actor_id = '${guest}'), ',' order by created_at) from public.review_actions where track_id = '${tracks[0]}'`)).toBe(
    "approve:true,withdraw:true",
  );
  await phoneCtx.close();
  await ctx.close();
});

test("signing in brings along what this browser did as a guest", async ({ page, browser }) => {
  test.slow(); // three browsers
  const { projectId, tracks, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const email = newAddress();
  await typeCode(client, email, await askForCode(client, sharePath, email));
  const account = await sessionUserId(ctx);
  await reviewAs(client, projectId, { [tracks[0]]: "approve" });

  // Another device, where they comment, play and review before thinking of signing in.
  const { ctx: phoneCtx, page: phone } = await clientPage(browser);
  await phone.goto(sharePath);
  await phone.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(phone).toHaveURL(/\/review\//);
  const guest = await sessionUserId(phoneCtx);
  expect(guest).not.toBe(account);
  const comment = await postAs(phone, "J.M.", tracks[1], "Snare up a touch");
  const version = adminSql(`select current_version_id from public.tracks where id = '${tracks[1]}'`);
  expect((await userRpc(phone, "record_version_play", { p_version_id: version, p_heard_ms: 4000 })).status).toBe(204);
  await reviewAs(phone, projectId, { [tracks[1]]: "request_changes" });

  // The first try to bring it along fails; the page says so and tries again.
  const code = await askForCode(phone, sharePath, email);
  await phone.route("**/rpc/finish_guest_handoff", (route) => route.abort(), { times: 1 });
  await phone.getByLabel("Code").fill(code);
  await phone.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(phone.getByRole("heading", { name: "You're signed in" })).toBeFocused();
  expect(adminSql(`select author_user_id from public.comments where id = '${comment}'`)).toBe(guest);
  await phone.getByRole("button", { name: "Try again" }).click();
  await expect(phone.getByRole("banner").getByRole("button", { name: /account/i })).toBeVisible();
  expect(await sessionUserId(phoneCtx)).toBe(account);

  await phone.goto(`/review/${projectId}?track=${tracks[1]}`);
  const mine = phone.locator(`[data-comment-id="${comment}"]`);
  await mine.getByRole("button", { name: "Edit" }).click();
  await mine.getByRole("textbox").fill("Snare up 1 dB");
  await mine.getByRole("button", { name: "Save" }).click();
  await expect(mine).toContainText("Snare up 1 dB");
  expect(adminSql(`select heard_ms from public.version_plays where version_id = '${version}' and user_id = '${account}'`)).toBe("4000");
  expect(adminSql(`select string_agg(action || ':' || (actor_id = '${account}'), ',' order by created_at)
    from public.review_actions where track_id in ('${tracks[0]}', '${tracks[1]}')`)).toBe("approve:true,request_changes:true");
  await phoneCtx.close();
  await ctx.close();
});

test("an engineer who tries their own link in a private window and signs in there leaves that a guest's", async ({ page, browser }) => {
  const { projectId, tracks, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const guest = await sessionUserId(ctx);
  const comment = await postAs(client, "J.M.", tracks[0], "Testing the link");
  const email = `engineer-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  // One more member of the project's studio.
  adminSql(`insert into public.workspace_members (workspace_id, user_id, role)
    select p.workspace_id, u.id, 'member' from public.projects p, auth.users u where p.id = '${projectId}' and u.email = '${email}'`);
  try {
    const code = await askForCode(client, sharePath, email);
    await client.getByLabel("Code").fill(code);
    await client.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(client.getByRole("banner")).toContainText(email);
    expect(adminSql(`select author_user_id from public.comments where id = '${comment}'`)).toBe(guest);
    expect(adminSql(`select user_id from public.project_access where project_id = '${projectId}'`)).toBe(guest);
  } finally {
    adminSql(`delete from public.workspace_members where user_id = (select id from auth.users where email = '${email}')`);
  }
  await ctx.close();
});

test("someone new registers before Listen; a reload keeps the code step, and a wrong code says so", async ({ page, browser }) => {
  const { projectId, sharePath, ctx: other } = await sharedAlbum(page, browser);
  await other.close();
  const { ctx, page: client } = await clientPage(browser);
  const email = newAddress();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Sign in" }).click();
  await client.getByRole("button", { name: "Listen without signing in" }).click();
  await expect(client.getByRole("button", { name: "Listen", exact: true })).toBeVisible();
  expect(await sessionUserId(ctx)).toBeNull();

  const code = await askForCode(client, sharePath, email);
  await client.reload(); // as when a phone drops the page while the client is in the mail app
  await expect(client.getByRole("heading", { name: "Type the code we sent" })).toBeVisible();
  await expect(client.getByRole("main")).toContainText(email);
  const wrong = code === "12345678" ? "12345679" : "12345678";
  await client.getByLabel("Code").fill(wrong);
  await client.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(client.getByText("That code doesn't work. Check it, or send a new one.")).toBeVisible();
  await expect(client.getByLabel("Code")).toBeFocused();
  expect(await adminUserExists(email)).toBe(false);

  await typeCode(client, email, `${code.slice(0, 4)} ${code.slice(4)}`); // as some mail apps copy it
  await expect(client.getByText(`Signed in as ${email}.`)).toBeVisible();
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}`));
  await ctx.close();
});

test("a new code replaces the first, and Change address starts again", async ({ page, browser }) => {
  const { sharePath, ctx: other } = await sharedAlbum(page, browser);
  await other.close();
  const { ctx, page: client } = await clientPage(browser);
  const email = newAddress();
  const first = await askForCode(client, sharePath, email);
  const seen = new Set((await messagesTo(email)).map((m) => m.ID));
  await client.waitForTimeout(1_100); // Supabase allows one email a second per user on the local stack
  await client.getByRole("button", { name: "send a new code" }).click();
  await expect(client.getByText("We sent a new code.")).toBeVisible();
  const second = await newCode(email, seen);
  await client.getByLabel("Code").fill(first);
  await client.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(client.getByText("That code doesn't work.")).toBeVisible();
  await client.getByRole("button", { name: "Change address" }).click();
  await expect(client.getByLabel("Your email")).toHaveValue(email);
  expect(await adminUserExists(email)).toBe(false);

  await client.waitForTimeout(1_100);
  const third = await askForCode(client, sharePath, email);
  expect(third).not.toBe(second);
  await typeCode(client, email, third);
  await ctx.close();
});

test("Sign out ends this device only; Delete account keeps comments and approvals under their name", async ({ page, browser }) => {
  test.slow();
  const { projectId, tracks, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const id = await sessionUserId(ctx);
  const email = newAddress();
  await typeCode(client, email, await askForCode(client, sharePath, email));
  const comment = await postAs(client, "J.M.", tracks[0], "Bass is great now");
  await reviewAs(client, projectId, { [tracks[0]]: "approve" });

  const { ctx: phoneCtx, page: phone } = await clientPage(browser);
  await typeCode(phone, email, await askForCode(phone, sharePath, email));
  await phone.getByRole("banner").getByRole("button", { name: /account/i }).click();
  await expect(phone.getByRole("menu")).toContainText(email);
  await phone.getByRole("menuitem", { name: "Sign out on this device" }).click();
  await expect(phone.getByRole("button", { name: "Listen", exact: true })).toBeVisible();
  await expect(phone.getByRole("heading", { level: 1 })).toBeFocused();
  expect(await sessionUserId(phoneCtx)).toBeNull();

  // The first device is still signed in. It deletes the account from the review page.
  await client.goto(`/review/${projectId}`);
  await client.getByRole("banner").getByRole("button", { name: /account/i }).click();
  await client.getByRole("menuitem", { name: "Delete account…" }).click();
  const confirm = client.getByRole("dialog", { name: "Delete your account?" });
  await confirm.getByRole("button", { name: "Delete account" }).click();
  const done = client.getByRole("dialog", { name: "Your account is deleted" });
  await done.getByRole("button", { name: "Done" }).click();
  await expect(client).toHaveURL("/");
  expect(await sessionUserId(ctx)).toBeNull();
  expect(adminSql(`select count(*) from auth.users where id = '${id}'`)).toBe("0");
  expect(adminSql(`select author_name || ':' || (author_user_id is null) from public.comments where id = '${comment}'`)).toBe("J.M.:true");

  // The studio still sees both, under their name.
  await page.goto(`/projects/${projectId}?track=${tracks[0]}`);
  await expect(page.locator(`[data-comment-id="${comment}"]`)).toContainText("J.M.");
  expect(adminSql(`select display_name || ':' || action from public.review_actions where track_id = '${tracks[0]}'`)).toBe("J.M.:approve");
  await phoneCtx.close();
  await ctx.close();
});

test("an engineer's address on the landing gets a code too, never a link, and signs them in", async ({ page, browser }) => {
  const { sharePath, ctx: other } = await sharedAlbum(page, browser);
  await other.close();
  const email = `engineer-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  const { ctx, page: client } = await clientPage(browser);
  const code = await askForCode(client, sharePath, email);
  await client.getByLabel("Code").fill(code);
  await client.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(client.getByRole("banner")).toContainText(email); // the engineers' own header
  await ctx.close();
});

test("a password link offers Sign in, and still asks an account for its password", async ({ page, browser }) => {
  const { projectId, sharePath, ctx: other } = await sharedAlbum(page, browser);
  await other.close();
  const linkId = adminSql(`select id from public.share_links where project_id = '${projectId}'`);
  expect((await userRpc(page, "set_link_password", { p_link_id: linkId, p_password: "low-tide" })).status).toBe(200);
  const { ctx, page: client } = await clientPage(browser);
  const email = newAddress();
  await typeCode(client, email, await askForCode(client, sharePath, email));
  await expect(client.getByLabel("Password")).toBeVisible();
  await expect(client.getByText(`Signed in as ${email}.`)).toBeVisible();
  await ctx.close();
});

test("a client who signs in at mixdown.audio sees that they're signed in, and can sign out there", async ({ page, browser }) => {
  const { sharePath, ctx: other } = await sharedAlbum(page, browser);
  await other.close();
  const { ctx, page: client } = await clientPage(browser);
  const email = newAddress();
  await typeCode(client, email, await askForCode(client, sharePath, email));
  await client.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await client.getByRole("menuitem", { name: "Sign out on this device" }).click();
  await expect(client.getByRole("button", { name: "Listen", exact: true })).toBeVisible();

  await client.waitForTimeout(1_100); // Supabase allows one email a second per user on the local stack
  await client.goto(await requestMagicLink(client, email));
  await expect(client).toHaveURL("/");
  const main = client.getByRole("main");
  await expect(main).toContainText(`You're signed in as ${email}.`);
  await expect(main.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await client.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await client.getByRole("menuitem", { name: "Sign out on this device" }).click();
  await expect(main.getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(await sessionUserId(ctx)).toBeNull();
  await ctx.close();
});
