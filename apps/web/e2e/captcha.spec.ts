import { expect, test, type Page } from "@playwright/test";
import { messagesTo } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { adminInviteAndCreate } from "./tamper";

// The captcha on Listen and sign-in (ADR 0035, #23). It is off on the local stack, so these tests put a site key in the
// served page and stand in for Cloudflare's script: they prove our side. Cloudflare's own check is tried by hand
// (docs/development.md, "Captcha").

const TURNSTILE = "https://challenges.cloudflare.com/**";

/**
 * From the next page load on, the page's form gets a site key, as on production. The page's props reach React as strings
 * pushed onto `__next_f`, so this changes the prop on its way in. (Rewriting the response instead makes Chrome treat the page
 * as not local, and block its requests to the local stack.)
 */
async function withSiteKey(page: Page) {
  await page.addInitScript(() => {
    type Row = [number, string?];
    const rows: Row[] = [];
    let push = (row: Row) => Array.prototype.push.call(rows, row);
    Object.defineProperty(rows, "push", {
      get: () => ([kind, text]: Row) => push([kind, text?.replaceAll('"captchaKey":null', '"captchaKey":"test-key"')]),
      set: (next: typeof push) => (push = next),
    });
    Object.assign(self, { __next_f: rows });
  });
}

/** Stands in for Cloudflare's script. `asks` shows a box to click first, as for a visitor it doubts. Counts loads. */
async function fakeTurnstile(page: Page, { asks = false } = {}) {
  const loads = { count: 0 };
  await page.route(TURNSTILE, (route) => {
    loads.count++;
    return route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = {
        render(box, options) {
          const pass = () => options.callback("token-from-turnstile");
          if (!${asks}) { setTimeout(pass); return "w"; }
          options["before-interactive-callback"]();
          const b = document.createElement("button");
          b.type = "button"; b.textContent = "Verify you are human";
          b.onclick = () => { options["after-interactive-callback"](); pass(); };
          box.append(b);
          return "w";
        },
        remove() { document.querySelector("[data-testid=captcha]").replaceChildren(); },
      };`,
    });
  });
  return loads;
}

/** The captcha token in each request this page makes for a guest session. */
function guestSessionTokens(page: Page) {
  const tokens: (string | undefined)[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname.endsWith("/auth/v1/signup"))
      tokens.push(r.postDataJSON().gotrue_meta_security?.captcha_token);
  });
  return tokens;
}

test("Listen runs the check only when pressed, and only without a session", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Captcha ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await withSiteKey(client);
  const loads = await fakeTurnstile(client);
  const tokens = guestSessionTokens(client);
  await client.goto(sharePath);
  const listen = client.getByRole("button", { name: "Listen", exact: true });
  await expect(listen).toBeVisible();
  expect(loads.count).toBe(0);
  await listen.click();
  await expect(client).toHaveURL(/\/review\//);
  expect(loads.count).toBe(1);
  expect(tokens).toEqual(["token-from-turnstile"]);

  // The same browser on another link: it has a session, so no check.
  const other = await engineerShares(page, `Captcha again ${Date.now()}`);
  await client.goto(other.sharePath);
  await listen.click();
  await expect(client).toHaveURL(new RegExp(`/review/${other.projectId}`));
  expect(loads.count).toBe(1);
  expect(tokens).toHaveLength(1);
  await ctx.close();
});

test("with the check blocked, Listen says what to do and works on the next press", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Captcha blocked ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await withSiteKey(client);
  await client.route(TURNSTILE, (route) => route.abort());
  // Supabase's answer to a request without a token while its captcha is on.
  await client.route("**/auth/v1/signup", (route) =>
    route.request().postDataJSON().gotrue_meta_security?.captcha_token
      ? route.fallback()
      : route.fulfill({
          status: 400,
          headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "x-supabase-api-version", "x-supabase-api-version": "2024-01-01" },
          json: { code: "captcha_failed", message: "captcha protection: request disallowed (no captcha_token found)" },
        }),
  );
  await client.goto(sharePath);
  const listen = client.getByRole("button", { name: "Listen", exact: true });
  await listen.click();
  await expect(client.getByText("We couldn't check your browser. Turn off any ad or content blocker")).toBeVisible();

  await client.unroute(TURNSTILE);
  await fakeTurnstile(client);
  await listen.click();
  await expect(client).toHaveURL(/\/review\//);
  await ctx.close();
});

test("the login form asks for a click when Cloudflare does, then sends the email", async ({ page }) => {
  const email = `captcha-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  await withSiteKey(page);
  await fakeTurnstile(page, { asks: true });
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send magic link" }).click();
  await expect(page.getByRole("button", { name: "Tick the box to go on" })).toBeVisible();
  const sent = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/login");
  await page.getByRole("button", { name: "Verify you are human" }).click();
  expect((await sent).postData()).toContain("token-from-turnstile");
  await expect(page.getByRole("status")).toContainText(email);
  expect(await messagesTo(email)).toHaveLength(1);
});

test("with the check blocked, sign-in still works while Supabase's captcha is off", async ({ page }) => {
  // How RG lets people in when Cloudflare is down: one switch in Supabase, no deploy (docs/runbook.md).
  const email = `captcha-off-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  await withSiteKey(page);
  let blocked = 0;
  await page.route(TURNSTILE, (route) => {
    blocked++;
    return route.abort();
  });
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send magic link" }).click();
  await expect(page.getByRole("status")).toContainText(email);
  expect(blocked).toBe(1);
  expect(await messagesTo(email)).toHaveLength(1);
});

test("a check that never answers holds Listen back for 10 seconds, no longer", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Captcha slow ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.clock.install();
  await withSiteKey(client);
  let asked = 0;
  await client.route(TURNSTILE, () => void asked++); // left hanging
  const tokens = guestSessionTokens(client);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect.poll(() => asked).toBe(1);
  await client.clock.runFor(9_000);
  expect(tokens).toEqual([]);
  await client.clock.runFor(1_100);
  await expect(client).toHaveURL(/\/review\//); // without a token, so Supabase decides (its captcha is off here)
  expect(tokens).toEqual([undefined]);
  await ctx.close();
});
