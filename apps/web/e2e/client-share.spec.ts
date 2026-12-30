import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, engineerSharesByHand, revokeProjectLink, withoutCookie, openShare, createLinkIn, revokeIn } from "./share";
import { adminActiveLinkCount, adminDeleteUser, adminGrantCount, adminProjectGrants, sessionUserId } from "./tamper";
import { DEV2 } from "./users";

// The client side of share links (ADR 0005, issue #44): no account, one click, then listen.

/**
 * Records every inline error (ErrorText) that renders on the page, even for one frame (#62: a bogus
 * "Couldn't reach the server" flashed before a successful open). Install before clicking; check the
 * returned list once the destination page is visible, so late reports from the observer have arrived.
 */
async function watchErrorFlash(page: Page) {
  const seen: string[] = [];
  await page.exposeFunction("__errorFlash", (text: string) => { seen.push(text); });
  await page.evaluate(() => {
    const report = (window as unknown as { __errorFlash: (t: string) => void }).__errorFlash;
    new MutationObserver(() => {
      document.querySelectorAll("p.text-danger").forEach((p) => report(p.textContent ?? ""));
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return seen;
}

test("a client opens the link, clicks Listen and the mix plays, with no account", async ({ page, browser }) => {
  const title = `Client listen ${Date.now()}`;
  // The whole share by hand (New project, Add track, upload, Share dialog); other tests seed it (#445).
  const { projectId, sharePath } = await engineerSharesByHand(page, title);

  // Assertions are scoped to this browser and this track (not global user counts), so they hold while
  // other workers create anonymous clients in parallel (#163).
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: "Mixes have been shared with you" })).toBeVisible();
  await expect(client.getByText("No account needed. Listen in your browser.")).toBeVisible();
  await expect(client.getByText(title)).toHaveCount(0); // nothing about the track before redeeming
  expect(await sessionUserId(ctx)).toBeNull(); // viewing the link creates no user or session
  expect(await adminGrantCount(projectId)).toBe(0);

  const errors = await watchErrorFlash(client); // no error may flash during a successful open (#62)
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\/[0-9a-f-]{36}$/);
  await expect(client.getByRole("heading", { name: title })).toBeVisible();
  expect(errors).toEqual([]);
  await expect(client.getByText("The Testers")).toBeVisible(); // the project's artist (ADR 0017)
  await expect(client.getByText("C.S.")).toHaveCount(0); // never the studio's client name
  // Mastering stats (#190, ADR 0010): the client sees the same Stats panel as the studio, figures included.
  await client.getByTestId("version-stats").click();
  const stats = client.getByTestId("loudness-stats");
  // This fixture is digital silence, so every figure says so; the figures themselves are checked in waveform.spec.ts.
  for (const key of ["integrated", "short-term-max", "loudness-range", "true-peak", "sample-peak", "plr", "psr", "dr"]) {
    await expect(stats.getByTestId(`stat-${key}`).getByTestId("stat-value")).toHaveText("Silent");
  }
  // File info (#505): the same FILE group as the studio's, read from the WAV's header.
  await expect(stats.getByTestId("stat-format").getByTestId("stat-value")).toHaveText("WAV");
  await expect(stats.getByTestId("stat-sample-rate").getByTestId("stat-value")).toHaveText(/kHz$/);
  // Help links (#492): each label opens its own entry, the foot the page, in a new tab so playback isn't cut.
  const truePeak = stats.getByRole("link", { name: "True peak" });
  await expect(truePeak).toHaveAttribute("href", "/help/stats#true-peak");
  await expect(truePeak).toHaveAttribute("target", "_blank");
  await expect(stats.getByRole("link", { name: "What these numbers mean" })).toHaveAttribute("href", "/help/stats");
  await client.keyboard.press("Escape");
  // …and the page sends only what the player shows: the stats, never the studio's own fields (file name, storage keys,
  // hashes, the preview's clip count). The version payload rides in the page's flight data, so load the page whole.
  const html = await (await client.request.get(client.url())).text();
  // Keys as they appear in the flight data (quoted, the quotes escaped), so "dr" can't match "drop".
  for (const field of ["integrated_lufs", "sample_peak_dbfs", "short_term_max_lufs", "loudness_range_lu", "true_peak_dbtp", "dr", "sample_rate", "channels", "bit_rate_kbps"]) {
    expect(html, field).toMatch(new RegExp(`\\\\?"${field}\\\\?":`));
  }
  for (const field of ["original_filename", "object_key", "playback_clipped_samples", "sha256", "pcm_md5", "created_by"]) {
    expect(html, field).not.toContain(field);
  }
  const audio = client.locator("audio");
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration), { timeout: 15_000 }).toBeCloseTo(6, 0);
  await audio.evaluate((a: HTMLAudioElement) => { a.muted = true; return a.play(); });
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0.2);
  const clientId = await sessionUserId(ctx);
  expect(clientId).not.toBeNull();
  expect(await adminProjectGrants(projectId)).toEqual([{ userId: clientId, anonymous: true }]); // one anonymous client

  // Coming back: "Welcome back" and Open (#619), same anonymous user (the session is reused, not recreated).
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: /^Welcome back to / })).toBeVisible();
  await client.getByRole("link", { name: "Open" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await sessionUserId(ctx)).toBe(clientId);
  expect(await adminProjectGrants(projectId)).toEqual([{ userId: clientId, anonymous: true }]);
  await ctx.close();
});

test("revoking the link cuts the client off", async ({ page, browser }) => {
  const { projectUrl, sharePath } = await engineerShares(page, `Revoke me ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const listenUrl = client.url();

  await revokeProjectLink(page, projectUrl);

  const res = await client.goto(listenUrl);
  expect(res?.status()).toBe(404);
  await expect(client.getByRole("heading", { name: "This page isn't available" })).toBeVisible();
  await expect(client.locator("audio")).toHaveCount(0);
  // The landing page says so on load, with nothing to tap (#380).
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: "This link is no longer active" })).toBeVisible();
  await expect(client.getByText("Ask for a new one.")).toBeVisible();
  await expect(client.getByRole("button", { name: "Listen", exact: true })).toHaveCount(0);
  await ctx.close();
});

test("a malformed or unknown link says so", async ({ browser }) => {
  const { ctx, page: client } = await clientPage(browser);
  await client.goto("/s/not-a-token");
  await expect(client.getByRole("heading", { name: "This link isn't valid" })).toBeVisible();
  await client.goto(`/s/${"x".repeat(32)}`); // well formed but unknown: the same as a dead link (#380)
  await expect(client.getByRole("heading", { name: "This link is no longer active" })).toBeVisible();
  await expect(client.getByRole("button", { name: "Listen", exact: true })).toHaveCount(0);
  await ctx.close();
});

test("an anonymous client can't use the engineer pages", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Engineer only ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);

  await client.goto(trackUrl); // the engineer's page for the very track they can listen to
  await expect(client).toHaveURL(/\/login/);
  await ctx.close();
});

test("the engineer opening their own link is told so, and can preview the client view", async ({ page }) => {
  const title = `Own link ${Date.now()}`;
  const { projectUrl, sharePath } = await engineerShares(page, title);
  await page.goto(sharePath);
  await expect(page.getByRole("heading", { name: "This is your share link" })).toBeVisible();
  await expect(page.getByText("No account needed")).toHaveCount(0);
  // What the client really sees first (#538 finding 9): not this page.
  await expect(page.getByText("C.S. first sees a short page with your studio name, the project and a Listen button, then the review page.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to project" })).toHaveAttribute("href", new URL(projectUrl).pathname);
  const errors = await watchErrorFlash(page); // the owner saw an error flash here (#62)
  await page.getByRole("button", { name: "Preview as client" }).click(); // signed in already: no anonymous user
  await expect(page).toHaveURL(/\/review\//);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  expect(errors).toEqual([]);

  // After revoking, the page says what the client now sees, and offers no preview.
  await revokeProjectLink(page, projectUrl);
  await page.goto(sharePath);
  await expect(page.getByText("You revoked it")).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview as client" })).toHaveCount(0);
});

test("loading the link has no side effects, even for someone already signed in", async ({ page, browser }) => {
  const { projectId, sharePath } = await engineerShares(page, `No GET writes ${Date.now()}`);
  const other = await browser.newContext(); // another studio's engineer, signed in
  const otherPage = await other.newPage();
  await signIn(otherPage, DEV2);
  await otherPage.goto(sharePath);
  await expect(otherPage.getByRole("button", { name: "Listen", exact: true })).toBeVisible();
  expect(await adminGrantCount(projectId)).toBe(0); // nothing redeemed just by loading
  // Copy for a real account: not "no account needed", and not "your share link" (it isn't theirs).
  await expect(otherPage.getByText(`Signed in as ${DEV2}`)).toBeVisible();
  await expect(otherPage.getByText("No account needed")).toHaveCount(0);
  await expect(otherPage.getByRole("heading", { name: "This is your share link" })).toHaveCount(0);
  // Clicking adds the mix to THIS account (no anonymous user), and they can listen.
  const otherId = await sessionUserId(other);
  const errors = await watchErrorFlash(otherPage); // another engineer saw an error flash here (#62)
  await otherPage.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(otherPage).toHaveURL(/\/review\//);
  await expect(otherPage.getByRole("heading", { name: /No GET writes/ })).toBeVisible();
  expect(errors).toEqual([]);
  expect(await adminProjectGrants(projectId)).toEqual([{ userId: otherId, anonymous: false }]);
  expect(await sessionUserId(other)).toBe(otherId); // same session, not swapped for an anonymous one
  await other.close();
});

test("engineer Server Actions refuse an anonymous session (with a positive control)", async ({ page, browser }) => {
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Anon action ${Date.now()}`);

  // An anonymous client with a real session (they opened the share link).
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);

  // Capture the engineer's real "create share link" Server Action request: revoke, create, revoke.
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) {
      calls.push({ url: r.url(), headers: r.headers(), body: r.postData() ?? "" });
    }
  });
  await page.goto(projectUrl);
  const panel = await openShare(page);
  await revokeIn(page, panel);
  await createLinkIn(panel);
  await expect(panel.getByLabel("Share link")).toHaveValue(/\/s\//);
  const createCall = calls.at(-1)!;
  expect(createCall.body).toContain(projectId);
  await revokeIn(page, panel);
  expect(await adminActiveLinkCount(projectId)).toBe(0);

  // Replay it with the ANONYMOUS client's session. Posted to "/" so the proxy's redirect for /tracks/**
  // can't mask what the action itself does.
  const headers = withoutCookie(createCall.headers);
  const target = new URL("/", createCall.url).toString();
  await ctx.request.post(target, { headers, data: createCall.body });
  expect(await adminActiveLinkCount(projectId)).toBe(0); // refused: no link created

  // Positive control: the same replay with the ENGINEER's session does create a link, so the replay
  // mechanism works and the refusal above is meaningful.
  await page.request.post(target, { headers, data: createCall.body });
  expect(await adminActiveLinkCount(projectId)).toBe(1);
  await ctx.close();
});

test("a stale session (its anonymous user was deleted) recovers instead of getting stuck", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Stale session ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);

  const stale = await sessionUserId(ctx);
  await adminDeleteUser(stale!); // e.g. a future cleanup job; the browser still holds the cookie
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//); // a fresh anonymous session, not "Try again"
  expect(await sessionUserId(ctx)).not.toBe(stale);
  await ctx.close();
});

test("a failed session check (offline, 5xx) keeps the client's session instead of replacing it", async ({ page, browser }) => {
  // Two links: the client gets a session on the first, then taps Listen on the second (one they hold no grant on,
  // so it isn't the returning client's Open, #619).
  const { sharePath: first } = await engineerShares(page, `Flaky check ${Date.now()}`);
  const { sharePath } = await engineerShares(page, `Flaky check 2 ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(first);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const session = await sessionUserId(ctx);

  // Supabase's "who am I" check fails: first the network, then a server error. One route for the whole test: adding a
  // `times: 1` route again as the last one expires sometimes left the page without any, and the check succeeded (#873).
  let fail: "abort" | "500" | null = null;
  await client.route("**/auth/v1/user", (r) =>
    fail === "abort" ? r.abort() : fail === "500" ? r.fulfill({ status: 500, body: "{}" }) : r.continue(),
  );
  for (const how of ["abort", "500"] as const) {
    fail = how;
    await client.goto(sharePath);
    await client.getByRole("button", { name: "Listen", exact: true }).click();
    await expect(client.getByText("Couldn't reach the server. Try again.")).toBeVisible();
    expect(await sessionUserId(ctx)).toBe(session); // no new identity
  }

  // The next click works with the SAME session: still no new anonymous user.
  fail = null;
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await sessionUserId(ctx)).toBe(session);
  await ctx.close();
});
