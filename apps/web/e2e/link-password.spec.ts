import { expect, test } from "@playwright/test";
import { clientPage, closeShare, engineerShares, holdHydration, openShare } from "./share";
import { adminGrantCount, publicAuth } from "./tamper";

// A review link's password (#428, ADR 0028 points 8 to 13, flow review #538). The studio adds it in Share; a client
// already in is asked for it on their next visit (from the review page to the landing's field), a wrong one says so,
// the right one lets them back; the raw API can't redeem without it (tamper test); removing it shows None.

const PASSWORD = "paper-lanterns-tuesday";

test("the studio adds a password; a client already in types it; the raw API can't skip it", async ({ page, browser }) => {
  test.slow(); // two browsers and several page loads
  const title = `Password ${Date.now()}`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, title);

  // A client opens the link before there is a password.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  // Without a password the landing names the project and its artist (#701 C1).
  await expect(client.getByTestId("shared-project")).toContainText("The Testers");
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const reviewUrl = client.url();

  // The studio adds one: the row says On, after a reload too.
  await page.goto(projectUrl);
  let dialog = await openShare(page);
  const row = dialog.getByTestId("link-password");
  await expect(row.getByTestId("link-password-value")).toHaveText("None");
  await row.getByRole("button", { name: "Add a password" }).click();
  await row.getByLabel("Password").fill(PASSWORD);
  await row.getByRole("button", { name: "Set password" }).click();
  await expect(row.getByTestId("link-password-value")).toHaveText("On");
  await page.reload();
  dialog = await openShare(page);
  await expect(dialog.getByTestId("link-password-value")).toHaveText("On");
  await closeShare(page);

  // Tamper: a fresh anonymous user on the raw API redeems without the password: refused, no grant (ADR 0028 point 11).
  const grants = await adminGrantCount(projectId);
  const { auth, anon } = publicAuth();
  const signup = await fetch(`${auth}/signup`, {
    method: "POST",
    headers: { apikey: anon, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(signup.ok).toBe(true);
  const { access_token } = (await signup.json()) as { access_token: string };
  const token = sharePath.split("/").pop();
  const redeem = await fetch(`${auth.replace(/\/auth\/v1$/, "/rest/v1")}/rpc/redeem_share_link`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ link_token: token }),
  });
  expect(redeem.status).toBe(200);
  expect(await redeem.json()).toEqual({ refused: "password" });
  expect(await adminGrantCount(projectId)).toBe(grants);
  // …and a read-only GET can't skip the guess count or tell a right password from a wrong one (Claude review, #642).
  const viaGet = async (pw: string) => {
    const q = new URLSearchParams({ link_token: token ?? "", link_password: pw });
    const res = await fetch(`${auth.replace(/\/auth\/v1$/, "/rest/v1")}/rpc/redeem_share_link?${q}`, {
      headers: { apikey: anon, Authorization: `Bearer ${access_token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  const [wrongGet, rightGet] = [await viaGet("not-it-at-all"), await viaGet(PASSWORD)];
  expect(wrongGet.body.code).toBe("25006");
  expect(rightGet).toEqual(wrongGet);
  expect(await adminGrantCount(projectId)).toBe(grants);

  // The client already in is sent from the review page to the landing's password field.
  await client.goto(reviewUrl);
  await expect(client).toHaveURL(new RegExp(`${sharePath}$`));
  await expect(client.getByText("They added a password. Type the one they gave you.")).toBeVisible();
  // With one it says nothing about the project until the password is typed (#701 C1, ADR 0004 amended).
  await expect(client.getByTestId("shared-project")).toHaveCount(0);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client.getByText("Type the password.")).toBeVisible();
  await client.getByLabel("Password").fill("paper-lanterns");
  // While it's checked the field ignores typing and deleting, so nothing typed is lost when it's refused (#998).
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await client.route(`**${sharePath}`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client.getByLabel("Password")).toHaveAttribute("aria-busy", "true");
  await client.getByLabel("Password").focus();
  await client.keyboard.press("End");
  await client.keyboard.press("Backspace");
  await client.keyboard.type("-more");
  // A word composed by the keyboard, as on Android: the browser doesn't let a page cancel that.
  const cdp = await ctx.newCDPSession(client);
  await cdp.send("Input.imeSetComposition", { text: "mor", selectionStart: 3, selectionEnd: 3 });
  await cdp.send("Input.insertText", { text: "more" });
  await expect(client.getByLabel("Password")).toHaveValue("paper-lanterns");
  answer();
  await expect(client.getByText(/^That isn't the password\. Check it with/)).toBeVisible();
  // A refusal puts focus back in the field, described by the error, and password managers may fill it (#690).
  const field = client.getByLabel("Password");
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(/^That isn't the password\./);
  await expect(field).toHaveValue("paper-lanterns"); // kept, so a typo can be corrected
  await expect(field).toHaveAttribute("autocomplete", "current-password");
  // A username names the link, so a password manager saves one password per link, not one for the whole site.
  await expect(client.locator('input[autocomplete="username"]')).toHaveValue(new RegExp(` · ${token?.slice(0, 8)}$`));
  await client.getByLabel("Password").fill(PASSWORD);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(reviewUrl);
  await expect(client.getByRole("heading", { name: title })).toBeVisible();

  // Typed once in this browser: the landing welcomes them back with Open and no field (#619, ADR 0028 point 11).
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: /^Welcome back to / })).toBeVisible();
  await expect(client.getByRole("link", { name: "Open" })).toBeVisible();
  await expect(client.getByLabel("Password")).toHaveCount(0);

  // The studio removes it.
  dialog = await openShare(page);
  await dialog.getByRole("button", { name: "Remove the password" }).click();
  await expect(dialog.getByTestId("link-password-value")).toHaveText("None");
  await closeShare(page);
  await ctx.close();
});

test("a password typed before the page is ready still opens the mixes, and never shows in the address (#998)", { tag: "@webkit" }, async ({ page, browser }) => {
  test.slow(); // three browsers and several page loads
  const { projectUrl, sharePath } = await engineerShares(page, `Early ${Date.now()}`);
  await page.goto(projectUrl);
  const row = (await openShare(page)).getByTestId("link-password");
  await row.getByRole("button", { name: "Add a password" }).click();
  await row.getByLabel("Password").fill(PASSWORD);
  await row.getByRole("button", { name: "Set password" }).click();
  await expect(row.getByTestId("link-password-value")).toHaveText("On");

  // Typed early, Listen pressed early or only once React runs: React marks the nodes it has taken over.
  for (const pressed of ["early", "late"]) {
    const { ctx, page: client } = await clientPage(browser);
    const visited: string[] = [];
    client.on("framenavigated", (frame) => visited.push(frame.url()));
    await holdHydration(client, 1500);
    await client.goto(sharePath);
    const field = client.getByLabel("Password");
    const hydrated = () => field.evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps")));
    await field.fill(PASSWORD);
    expect(await hydrated()).toBe(false);
    if (pressed === "late") await expect.poll(hydrated).toBe(true);
    await client.getByRole("button", { name: "Listen", exact: true }).click();
    await expect(client).toHaveURL(/\/review\//);
    expect(visited.filter((url) => url.includes("password="))).toEqual([]);
    await ctx.close();
  }
});
