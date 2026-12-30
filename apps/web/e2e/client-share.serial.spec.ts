import { expect, test } from "@playwright/test";
import { clientPage, engineerShares, withoutCookie } from "./share";
import { adminAnonymousUserCount, adminGrantCount, sessionUserId } from "./tamper";

// Share-link rules that can only be proved by counting ALL anonymous users. This file runs in the
// "serial" project, alone, after every parallel test has finished (playwright.config.ts), so no other
// worker changes the count mid-test (#163, Claude review on PR #165).

test("Listen creates exactly one anonymous user, and coming back creates none", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Listen count ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  const anonBefore = await adminAnonymousUserCount();

  await client.goto(sharePath);
  expect(await adminAnonymousUserCount()).toBe(anonBefore); // viewing the link creates no user
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await adminAnonymousUserCount()).toBe(anonBefore + 1); // one, not one per retry or render

  // Coming back: "Welcome back" and Open (#619), which goes straight in with the same session.
  await client.goto(sharePath);
  await client.getByRole("link", { name: "Open" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await adminAnonymousUserCount()).toBe(anonBefore + 1);
  await ctx.close();
});

test("the redeem action never creates users: replayed without a session it is refused", async ({ page, browser }) => {
  const { projectId, sharePath } = await engineerShares(page, `Replay redeem ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);

  // Capture the real redeem Server Action request from a normal client click.
  let captured: { url: string; headers: Record<string, string>; body: string } | null = null;
  client.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"] && !captured) {
      captured = { url: r.url(), headers: r.headers(), body: r.postData() ?? "" };
    }
  });
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(captured).not.toBeNull();

  // Replay it from a browser with no cookies: no session → refused, and no anonymous user is created.
  const stranger = await browser.newContext();
  const grantsBefore = await adminGrantCount(projectId);
  const anonBefore = await adminAnonymousUserCount();
  const headers = withoutCookie(captured!.headers);
  const res = await stranger.request.post(captured!.url, { headers, data: captured!.body });
  // No user at all (a server-side sign-in that never sets a cookie would still burn the anonymous limit),
  // and no session handed back.
  expect(await adminAnonymousUserCount(), "the replayed action must not create an anonymous user").toBe(anonBefore);
  expect(await sessionUserId(stranger)).toBeNull();
  expect(res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie" && /sb-.+-auth-token/.test(h.value))).toEqual([]);
  expect(await adminGrantCount(projectId)).toBe(grantsBefore);
  expect(await res.text()).toContain("listening session");
  await stranger.close();
  await ctx.close();
});
