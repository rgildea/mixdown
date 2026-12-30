import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { engineerShares as seedShare, revokeProjectLink } from "./share";
import { DEV2 } from "./users";
import { trackIdOf, untilNextSigningSecond } from "./projects";
import { expectOriginRefused, recordActions, replayAction, tamperAction } from "./tamper";

// Timestamped comments (issue #46): a client comments at a moment, the engineer sees it there.
// Each test here sets up its own tracks, so none depends on another: Playwright spreads them over the workers
// instead of running the whole file on one, which would leave that worker finishing alone (#446).
test.describe.configure({ mode: "parallel" });

/** Mono 8 kHz 16-bit WAV, a quiet square wave (so the waveform has bars). Small even at 100 s. */
function wav(seconds: number): Buffer {
  const rate = 8000, frames = rate * seconds, data = frames * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  for (let f = 0; f < frames; f++) b.writeInt16LE(f % 80 < 40 ? 4000 : -4000, 44 + f * 2);
  return b;
}

/** Engineer uploads a 100 s mix and creates a share link. 100 s makes waveform x% = x seconds. */
const engineerShares = (page: Page, title: string) =>
  seedShare(page, title, { name: "comment mix.wav", mimeType: "audio/wav", buffer: wav(100) });

const audioTime = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime);
const audioPaused = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.paused);

/** A seek, as the native controls would make one. */
async function seekTo(page: Page, seconds: number) {
  await page.locator("audio").evaluate((a: HTMLAudioElement, s) => (a.currentTime = s), seconds);
}

/** Clicks the waveform at `fraction` of its width (on a 100 s mix, fraction × 100 seconds). */
async function clickWaveform(wave: Locator, fraction: number) {
  const box = (await wave.boundingBox())!;
  await wave.click({ position: { x: box.width * fraction, y: box.height / 2 } });
}

test("a client comments at 1:23; the engineer sees it at 1:23 and clicking it seeks there", async ({ page, browser }) => {
  const title = `Comments ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);

  // Focusing the composer captures the playhead.
  await seekTo(client, 83.4);
  await client.getByLabel("Comment", { exact: true }).focus();
  await expect(client.getByTestId("draft-time")).toContainText("1:23");
  await expect(client.getByTestId("draft-pin")).toHaveAttribute("data-at-ms", "83400");

  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Vocal a touch loud here");
  await client.getByRole("button", { name: "Post comment" }).click();

  const list = client.getByRole("region", { name: "Comments" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("1:23");
  await expect(list).toContainText("C.S.");
  await expect(list).toContainText("Vocal a touch loud here");
  await expect(client.getByTestId("comment-pin")).toHaveAttribute("data-at-ms", "83400");
  await expect(client.getByTestId("draft-pin")).toHaveCount(0); // the draft is gone once posted
  // Screen readers hear where it went (#688).
  await expect(client.getByRole("status").filter({ hasText: "Comment posted" })).toHaveText("Comment posted at 1:23");
  // A second comment at the same time empties the line before refilling it, so it's announced again.
  const status = client.getByTestId("comment-status");
  await status.evaluate((el) => {
    const seen: string[] = [];
    (window as unknown as { statusSeen: string[] }).statusSeen = seen;
    new MutationObserver(() => seen.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await client.getByLabel("Comment", { exact: true }).focus();
  await expect(client.getByTestId("draft-time")).toContainText("1:23");
  await client.getByLabel("Comment", { exact: true }).fill("And the snare");
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect
    .poll(() => client.evaluate(() => (window as unknown as { statusSeen: string[] }).statusSeen))
    .toEqual(["", "Comment posted at 1:23"]);

  // The name is remembered for the next comment.
  await client.reload();
  await client.getByLabel("Comment", { exact: true }).focus();
  await expect(client.getByLabel("Your name")).toHaveCount(0);
  await expect(client.getByText("Posting as C.S.")).toBeVisible();
  await ctx.close();

  // The engineer sees it on the track page (after a refresh), and clicking it seeks without playing.
  await page.goto(trackUrl);
  const engineerList = page.getByRole("region", { name: "Comments" });
  await expect(engineerList).toContainText("Vocal a touch loud here");
  await expect(engineerList).toContainText("C.S.");
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  await engineerList.getByRole("button", { name: "Seek to 1:23" }).first().click(); // both comments are at 1:23
  await expect.poll(() => audioTime(page)).toBeCloseTo(83.4, 1);
  expect(await audioPaused(page)).toBe(true);
});

test("the draft's time: seeks move it, the × clears it, a seek brings it back, Esc cancels", async ({ page }) => {
  await engineerShares(page, `Draft ${Date.now()}`);
  const wave = page.getByTestId("waveform");
  await expect(wave).toHaveAttribute("data-ready", "true");
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  const comment = page.getByLabel("Comment", { exact: true });
  const draftTime = page.getByTestId("draft-time");

  // Seeking before a draft exists changes nothing in the composer.
  await seekTo(page, 10);
  await expect(draftTime).toHaveCount(0);

  await comment.focus();
  await expect(draftTime).toContainText("0:10");
  await comment.fill("Kick is buried");

  // Clicking the waveform with a draft open seeks, moves the draft, and does not start playback.
  await clickWaveform(wave, 0.5);
  await expect(draftTime).toContainText(/0:(49|50|51)/);
  expect(await audioPaused(page)).toBe(true);

  // × removes the time: the comment would be on the whole mix.
  await page.getByRole("button", { name: /Remove timestamp/ }).click();
  await expect(draftTime).toContainText("On the whole mix");
  await expect(page.getByTestId("draft-pin")).toHaveCount(0);

  // A seek with the draft open pins it to a time again.
  await seekTo(page, 30);
  await expect(draftTime).toContainText("0:30");

  // Esc cancels the draft; the next focus starts a fresh one at the playhead.
  await comment.press("Escape");
  await expect(draftTime).toHaveCount(0);
  await expect(comment).toHaveValue("");
  await seekTo(page, 42);
  await comment.focus();
  await expect(draftTime).toContainText("0:42");

  // A whole-mix comment, posted with the keyboard (engineers pick a display name too: no email shown).
  await page.getByRole("button", { name: /Remove timestamp/ }).click();
  if (await page.getByLabel("Your name").count()) await page.getByLabel("Your name").fill("R.G.");
  await comment.fill("Overall: great balance");
  await comment.press("ControlOrMeta+Enter");
  const list = page.getByRole("region", { name: "Comments" });
  await expect(list).toContainText("Whole mix");
  await expect(list).toContainText("Overall: great balance");
  await expect(page.getByTestId("comment-pin")).toHaveCount(0); // whole-mix comments have no pin
});

test("posting a comment refreshes the page from the server, and the same <audio> keeps playing (#72, ADR 0022)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Playback ${Date.now()}`);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);

  // Tag the page and the audio element: a reload or a re-mounted player would lose the tags.
  await client.evaluate(() => ((window as unknown as { __probe: boolean }).__probe = true));
  const audio = client.locator("audio");
  const src = await audio.evaluate((a: HTMLAudioElement) => {
    a.dataset.probe = "same";
    return a.currentSrc;
  });
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => audioTime(client)).toBeGreaterThan(0.5);

  // The first comment also saves the client's name (which writes the session cookie).
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Love the intro");
  const before = await audioTime(client);
  // Posting is a Server Action that refreshes the page (ADR 0022): the comment comes back in the server's render.
  const actions = recordActions(client);
  const posted = client.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  await client.getByRole("button", { name: "Post comment" }).click();
  expect((await posted).status()).toBe(200);

  const list = client.getByRole("region", { name: "Comments" });
  await expect(list).toContainText("Love the intro");
  await expect(client.getByTestId("comment-pin")).toHaveCount(1);
  await expect(client.getByText("Posting as C.S.")).toHaveCount(0); // composer reset

  // The comment above came back in the server's render, so the refresh has landed. The audio playing on for a
  // second past the click shows nothing reloaded (a reload would stop it at 0); then check it's the same element.
  await expect.poll(() => audioTime(client)).toBeGreaterThan(before + 1);
  expect(await client.evaluate(() => (window as unknown as { __probe?: boolean }).__probe)).toBe(true);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.dataset.probe)).toBe("same");
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentSrc)).toBe(src);
  expect(await audioPaused(client)).toBe(false);
  expect(actions).toHaveLength(1);

  // A second post (the name is saved now) keeps playing too.
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Comment", { exact: true }).fill("Chorus lift is great");
  const again = await audioTime(client);
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect.poll(() => audioTime(client)).toBeGreaterThan(again + 0.5);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.dataset.probe)).toBe("same");
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentSrc)).toBe(src);
  expect(await audioPaused(client)).toBe(false);
  expect(actions).toHaveLength(2);
  await ctx.close();
});

test("postComment refuses calls from another site and calls without a session (#72)", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Refuse post ${Date.now()}`);
  const { ctx, client } = await clientListens(browser, sharePath);
  const actions = recordActions(client);
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("The real one");
  await client.getByRole("button", { name: "Post comment" }).click();
  const list = client.getByRole("region", { name: "Comments" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  const versionId = (await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id"))!;
  const args = [{ trackId: trackIdOf(trackUrl), versionId, atMs: 0, body: "Replayed", authorName: "C.S." }];

  // Positive control: the replay works with the client's own session.
  expect(await replayAction(client.request, actions[0], args)).toMatchObject({ ok: true });

  // Without a session (no cookies).
  const stranger = await browser.newContext();
  expect(await replayAction(stranger.request, actions[0], args)).toEqual({
    ok: false,
    error: "Your session ended. Open the share link again.",
  });
  await stranger.close();

  // From another site (CSRF): Next refuses an action whose Origin isn't the page's host.
  await expectOriginRefused(client.request, actions[0], args);

  await client.reload();
  await expect(list.getByRole("listitem")).toHaveCount(2); // the real one and the control
  await ctx.close();
});

/**
 * Counts each storage URL a script gives an <audio> to load (a src set, or load() with one), however often the browser
 * then requests it. An element in the page's HTML isn't counted.
 */
async function countAudioLoads(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __audioLoads: number };
    w.__audioLoads = 0;
    const storage = (v: unknown) => typeof v === "string" && v.startsWith("http://127.0.0.1:55340/");
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, "src")!;
    Object.defineProperty(proto, "src", {
      ...src,
      set(this: HTMLMediaElement, v: string) {
        if (storage(v)) w.__audioLoads++;
        src.set!.call(this, v);
      },
    });
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (this: Element, name: string, v: string) {
      if (this instanceof HTMLMediaElement && name === "src" && storage(v)) w.__audioLoads++;
      return setAttribute.call(this, name, v);
    };
    const load = proto.load;
    proto.load = function (this: HTMLMediaElement) {
      if (storage(this.getAttribute("src"))) w.__audioLoads++;
      return load.call(this);
    };
  });
}
const audioLoads = (page: Page) => page.evaluate(() => (window as unknown as { __audioLoads: number }).__audioLoads);

/** Opens the client's listen page for a fresh share link, with the player loaded. */
async function clientListens(browser: Browser, sharePath: string, before?: (p: Page) => Promise<unknown>) {
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  if (before) await before(client);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  return { ctx, client };
}

test("an expired audio URL is re-signed in place: playback resumes where it was, no reload (#72)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Expiry ${Date.now()}`);
  const t0 = new Date("2026-11-21T12:00:00Z");
  const { ctx, client } = await clientListens(browser, sharePath, (p) => p.clock.setFixedTime(t0));
  const audio = client.locator("audio");
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  const first = await audio.evaluate((a: HTMLAudioElement) => a.currentSrc);
  await client.evaluate(() => ((window as unknown as { __probe: boolean }).__probe = true));

  // A draft is open at 0:40; restoring the position after the swap must not move it.
  await seekTo(client, 40);
  await client.getByLabel("Comment", { exact: true }).focus();
  await expect(client.getByTestId("draft-time")).toContainText("0:40");

  // 51 minutes later the URL is about to expire: pressing play re-signs it first. The browser's clock is fake
  // but the server signs with real time, to the second: let that second pass so the new URL differs from the first
  // (against the fast production build both signings can land in the same second).
  await untilNextSigningSecond(client, first);
  await client.clock.setFixedTime(new Date(t0.getTime() + 51 * 60_000));
  const resigned = client.waitForResponse((r) => /\/api\/versions\/[0-9a-f-]{36}\/playback$/.test(r.url()));
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  expect((await resigned).status()).toBe(200);
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentSrc)).not.toBe(first);
  await expect.poll(() => audioPaused(client)).toBe(false);
  await expect.poll(() => audioTime(client)).toBeGreaterThan(40.5);
  expect(await audioTime(client)).toBeLessThan(45);
  await expect(client.getByTestId("draft-time")).toContainText("0:40");
  expect(await client.evaluate(() => (window as unknown as { __probe?: boolean }).__probe)).toBe(true);
  await ctx.close();
});

test("audio that fails to load (an expired or refused URL) gets a fresh URL and plays (#72)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Refused ${Date.now()}`);
  // Storage refuses the first audio request, as it would once the page's signed URL expired.
  let refusals = 0;
  const { ctx, client } = await clientListens(browser, sharePath, (p) =>
    p.route(/127\.0\.0\.1:55340\//, (route) =>
      refusals++ === 0 ? route.fulfill({ status: 403, body: "expired" }) : route.continue(),
    ),
  );
  const audio = client.locator("audio");
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  expect(refusals).toBeGreaterThan(1);
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => audioTime(client)).toBeGreaterThan(0.5);
  await expect(client.getByTestId("playback-problem")).toHaveCount(0);

  await ctx.close();
});

test("if a fresh audio URL fails too, the player says so instead of retrying, and Try again loads it (#72, #38)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Refused twice ${Date.now()}`);
  let resigns = 0;
  let probes = 0;
  const { ctx, client } = await clientListens(browser, sharePath, async (p) => {
    p.on("request", (r) => /\/playback(\?|$)/.test(r.url()) && resigns++);
    await countAudioLoads(p);
    await p.route(/127\.0\.0\.1:55340\//, (route) => (route.request().resourceType() === "fetch" && probes++, route.fulfill({ status: 403, body: "expired" })));
  });
  // The file exists (the re-sign checked), but storage refuses this browser the bytes: a retry may help, not "format".
  const problem = client.getByTestId("playback-problem");
  await expect(problem).toContainText("Couldn't load v1.");
  await expect(problem).toContainText("Check your connection, then try again.");
  // Proves a retry loop did NOT start, so only time can show it (#447): a loop would add requests within this second.
  await client.waitForTimeout(1000);
  expect(resigns).toBe(1);
  // After the page's own URL (in its HTML): one load of the fresh URL, and one bytes probe. Counted as loads the page
  // started, not as storage requests: Chromium may request a refused media URL again on its own (#789, #703).
  expect(await audioLoads(client)).toBe(1);
  expect(probes).toBe(1);

  await client.unroute(/127\.0\.0\.1:55340\//);
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  expect(resigns).toBe(2); // re-signed in place: no page reload
  await ctx.close();
});

test("a refresh ahead of expiry that fails leaves the mix playing (#72, #38)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Early refresh fails ${Date.now()}`);
  const t0 = new Date("2026-11-21T12:00:00Z");
  const { ctx, client } = await clientListens(browser, sharePath, (p) => p.clock.setFixedTime(t0));
  const audio = client.locator("audio");
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
  // 51 minutes later the URL still has ~9 minutes: play re-signs first, and that request fails.
  await client.route("**/api/versions/*/playback*", (route) => route.fulfill({ status: 500, body: "{}" }));
  await client.clock.setFixedTime(new Date(t0.getTime() + 51 * 60_000));
  const resigned = client.waitForResponse((r) => /\/api\/versions\/[0-9a-f-]{36}\/playback/.test(r.url()));
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  expect((await resigned).status()).toBe(500);
  await expect.poll(() => audioTime(client)).toBeGreaterThan(0.5);
  expect(await audioPaused(client)).toBe(false);
  await expect(client.getByTestId("playback-problem")).toHaveCount(0);
  await ctx.close();
});

test("GET /api/versions/:id/playback signs only for people who can see the mix (#72)", async ({ page, browser }) => {
  const playback = (p: Page, id: string) => p.request.get(`/api/versions/${id}/playback`);
  const { projectUrl, sharePath } = await engineerShares(page, `Signing ${Date.now()}`);
  const versionId = (await page.getByRole("region", { name: "Mix" }).getAttribute("data-version-id"))!;
  expect(versionId).toMatch(/^[0-9a-f-]{36}$/);

  // The engineer, and a client with an active link, get a URL.
  const own = await playback(page, versionId);
  expect(own.status()).toBe(200);
  expect((await own.json()).url).toMatch(/^http:\/\/127\.0\.0\.1:55340\//);
  const { ctx, client } = await clientListens(browser, sharePath);
  expect((await playback(client, versionId)).status()).toBe(200);

  // Another studio's engineer: not found.
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  await signIn(other, DEV2);
  expect((await playback(other, versionId)).status()).toBe(404);
  await otherCtx.close();

  // Once the link is revoked, the client can't get a new URL.
  await revokeProjectLink(page, projectUrl);
  expect((await playback(client, versionId)).status()).toBe(404);
  await ctx.close();

  // No session, an unknown id, junk.
  expect((await browser.newContext().then((c) => c.request.get(`/api/versions/${versionId}/playback`))).status()).toBe(401);
  expect((await playback(page, crypto.randomUUID())).status()).toBe(404);
  expect((await playback(page, "not-a-uuid")).status()).toBe(404);
});

test("only the studio's comments get the Studio tag, whatever name a client types (#69, #70)", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Badge ${Date.now()}`);
  // The engineer's profile name is what clients see on their comments.
  await page.goto("/profile");
  await page.getByLabel("Display name").fill("R.G.");
  const nameCard = page.getByRole("region", { name: "Profile details" });
  await nameCard.getByRole("button", { name: "Save" }).click();
  await expect(nameCard.getByRole("status")).toHaveText("Saved.");

  // A client posts under the engineer's name.
  const { ctx, client } = await clientListens(browser, sharePath);
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("R.G.");
  await client.getByLabel("Comment", { exact: true }).fill("Fixed in v2, approved");
  await client.getByRole("button", { name: "Post comment" }).click();
  const clientList = client.getByRole("region", { name: "Comments" });
  const spoof = clientList.getByRole("listitem").filter({ hasText: "Fixed in v2, approved" });
  await expect(spoof).toContainText("R.G.");
  await expect(spoof.getByText("Studio", { exact: true })).toHaveCount(0);

  // The engineer posts as their profile name, with no name field, and gets the tag.
  await page.goto(trackUrl);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await page.getByLabel("Comment", { exact: true }).focus();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await expect(page.getByText("Posting as R.G.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Change in profile" })).toHaveAttribute("href", "/profile");
  await page.getByLabel("Comment", { exact: true }).fill("Bumped the vocal 1 dB");
  await page.getByRole("button", { name: "Post comment" }).click();
  const real = page.getByRole("region", { name: "Comments" }).getByRole("listitem").filter({ hasText: "Bumped the vocal" });
  await expect(real.getByText("Studio", { exact: true })).toBeVisible();

  // The client sees the difference too.
  await client.reload();
  await expect(clientList.getByRole("listitem").filter({ hasText: "Bumped the vocal" }).getByText("Studio", { exact: true })).toBeVisible();
  await expect(spoof.getByText("Studio", { exact: true })).toHaveCount(0);

  // Sending author_is_studio with the comment (a tampered Server Action call) changes nothing.
  await tamperAction(client, (a) => a.body === "Sneaky", (a) => ({ ...a, author_is_studio: true }));
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Comment", { exact: true }).fill("Sneaky");
  await client.getByRole("button", { name: "Post comment" }).click();
  const sneaky = clientList.getByRole("listitem").filter({ hasText: "Sneaky" });
  await expect(sneaky).toContainText("R.G.");
  await expect(sneaky.getByText("Studio", { exact: true })).toHaveCount(0);
  await ctx.close();
});
