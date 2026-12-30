import { expect, test, type Locator, type Page } from "@playwright/test";
import { engineerShares as seedShare, clientPage } from "./share";
import { decodeSession, publicAuth } from "./tamper";

// Range comments (#139, ADR 0013 "Range comments", design in docs/specs/539-client-review-flow section 2).
test.describe.configure({ mode: "parallel" });

/** Mono 8 kHz 16-bit WAV, a quiet square wave (so the waveform has bars). 100 s: waveform x% = x seconds. */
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
const engineerShares = (page: Page, title: string) =>
  seedShare(page, title, { name: "range mix.wav", mimeType: "audio/wav", buffer: wav(100) });

const audioTime = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime);
const audioPaused = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.paused);

async function ready(page: Page) {
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);
}

/** Drags with the mouse across the waveform from one fraction of its width to another. */
async function drag(page: Page, wave: Locator, from: number, to: number) {
  const box = (await wave.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, y, { steps: 8 });
  await page.mouse.up();
}

test("a drag on the waveform marks a range, either way, without scrubbing; posted, it shows on the rail and in the list", async ({ page }) => {
  await engineerShares(page, `Range ${Date.now()}`);
  await ready(page);
  const wave = page.getByTestId("waveform");

  // Right to left: the earlier time is the start. The drag opens the composer and doesn't move the playhead.
  await drag(page, wave, 0.605, 0.425);
  const pin = page.getByTestId("draft-pin");
  await expect.poll(async () => Number(await pin.getAttribute("data-at-ms"))).toBeGreaterThan(41_000);
  expect(Number(await pin.getAttribute("data-at-ms"))).toBeLessThan(44_000);
  expect(Number(await pin.getAttribute("data-end-ms"))).toBeGreaterThan(59_000);
  expect(Number(await pin.getAttribute("data-end-ms"))).toBeLessThan(62_000);
  await expect(page.getByTestId("draft-range")).toBeVisible();
  await expect(page.getByTestId("draft-time")).toContainText(/0:4\d–(0:59|1:0\d)/);
  expect(await audioTime(page)).toBeLessThan(1);
  expect(await audioPaused(page)).toBe(true);
  // A range isn't offered "+ End at": it already has one.
  await expect(page.getByTestId("end-at")).toHaveCount(0);

  // A seek leaves the range as marked.
  await wave.click({ position: { x: (await wave.boundingBox())!.width * 0.1, y: 40 } });
  await expect.poll(() => audioTime(page)).toBeGreaterThan(8);
  expect(await audioTime(page)).toBeLessThan(12);
  await expect(page.getByTestId("draft-time")).toContainText(/0:4\d–/);

  if (await page.getByLabel("Your name").count()) await page.getByLabel("Your name").fill("R.G.");
  await page.getByLabel("Comment", { exact: true }).fill("Vocals too loud through the whole chorus");
  await page.getByRole("button", { name: "Post comment" }).click();

  const list = page.getByRole("region", { name: "Comments" });
  await expect(list).toContainText("Vocals too loud through the whole chorus");
  const time = list.getByRole("button", { name: /^Seek to 0:4\d–/ });
  await expect(time).toBeVisible();
  // The studio's page announces it too, with both ends (#688).
  await expect(page.getByTestId("comment-status")).toHaveText(/^Comment posted at 0:4\d to (0:59|1:0\d)$/);
  const bar = page.getByTestId("comment-range");
  await expect(bar).toHaveCount(1);
  const at = Number(await bar.getAttribute("data-at-ms"));
  expect(Number(await bar.getAttribute("data-end-ms")) - at).toBeGreaterThan(15_000);

  // Clicking it seeks to the start, without playing (as a point comment does).
  await time.click();
  await expect.poll(() => audioTime(page)).toBeCloseTo(at / 1000, 1);
  expect(await audioPaused(page)).toBe(true);
});

test("+ End at the playhead turns a point draft into a range; under 1 s past the start a tap shows how (#701 C7)", async ({ page }) => {
  await engineerShares(page, `End at ${Date.now()}`);
  await ready(page);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => (a.currentTime = 2));
  await page.getByLabel("Comment", { exact: true }).focus();
  await expect(page.getByTestId("draft-time")).toContainText("0:02");
  const endAt = page.getByTestId("end-at");
  const hint = page.getByText("Play to where it ends, then tap. Or post it as a point.");
  await expect(endAt).toHaveAttribute("aria-disabled", "true");
  await expect(hint).toHaveCount(0);
  // Greyed out but tappable: the tap explains instead of doing nothing, and leaves the draft a point. Playwright counts
  // aria-disabled as not enabled, so the click is forced (a real tap reaches it).
  await endAt.click({ force: true });
  await expect(hint).toBeVisible();
  await expect(page.getByTestId("draft-time")).not.toContainText("–");

  // Play on past the start (playback never moves the draft), then press it.
  await page.getByRole("button", { name: /^Play v/ }).click();
  await expect.poll(() => audioTime(page), { timeout: 10_000 }).toBeGreaterThan(3.5);
  await page.getByRole("button", { name: /^Pause v/ }).click();
  await expect(endAt).toHaveAttribute("aria-disabled", "false");
  await endAt.click();
  await expect(page.getByTestId("draft-time")).toContainText(/^Comment at 0:02–0:0[3-9]/);
  await expect(endAt).toHaveCount(0);

  // × drops the whole time, back to the whole mix.
  await page.getByRole("button", { name: /Remove timestamp 0:02–/ }).click();
  await expect(page.getByTestId("draft-time")).toContainText("On the whole mix");
});

test("tamper: the database refuses a range under 1 s, an end without a start, and times past the end of the mix (#139)", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Range tamper ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const token = decodeSession(await ctx.cookies())?.access_token;
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
  // This client sees only the shared track's one version.
  const [v] = (await (await fetch(`${rest}/versions?select=id,track_id,duration_ms`, { headers })).json()) as {
    id: string;
    track_id: string;
    duration_ms: number;
  }[];
  expect(v.duration_ms).toBeGreaterThan(99_000);
  const post = (at_ms: number | null, end_ms: number | null) =>
    fetch(`${rest}/comments`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({ track_id: v.track_id, version_id: v.id, at_ms, end_ms, body: "x", author_name: "Mallory" }),
    }).then(async (r) => (r.status === 201 ? 201 : ((await r.json()) as { code: string }).code));

  expect(await post(42_000, 42_999)).toBe("23514");
  expect(await post(null, 5_000)).toBe("23514");
  expect(await post(v.duration_ms - 5_000, v.duration_ms + 1)).toBe("23514");
  expect(await post(v.duration_ms + 1, null)).toBe("23514");
  // Positive controls: exactly 1 s, and a range ending exactly at the end of the mix.
  expect(await post(42_000, 43_000)).toBe(201);
  expect(await post(v.duration_ms - 5_000, v.duration_ms)).toBe(201);
  // Fixed once posted: no update grant on the range.
  const patched = await fetch(`${rest}/comments?body=eq.x`, { method: "PATCH", headers, body: JSON.stringify({ end_ms: 50_000 }) });
  expect(((await patched.json()) as { code: string }).code).toBe("42501");
  await ctx.close();
});

test("Loop plays the marked range over and over while a comment is written; a seek outside or Escape ends it (#548)", async ({ page }) => {
  await engineerShares(page, `Loop ${Date.now()}`);
  await ready(page);
  const wave = page.getByTestId("waveform");
  const loop = page.getByTestId("transport").getByRole("button", { name: "Loop" });
  await expect(loop).toHaveAttribute("aria-disabled", "true");

  // About 2 s of the 100 s mix, so a wrap comes soon.
  await drag(page, wave, 0.4, 0.42);
  const pin = page.getByTestId("draft-pin");
  await expect(pin).toHaveAttribute("data-end-ms", /\d/);
  const at = Number(await pin.getAttribute("data-at-ms")) / 1000;
  const end = Number(await pin.getAttribute("data-end-ms")) / 1000;
  await expect(loop).toHaveAttribute("aria-disabled", "false");
  await loop.click();
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  // The playhead was at 0:00: Loop takes it to the range's start.
  await expect.poll(() => audioTime(page)).toBeCloseTo(at, 1);

  // Count the wraps and how far play ever got, in the page: polling from here would miss them.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => {
    const w = window as Window & { __loop?: { wraps: number; max: number } };
    const seen = (w.__loop = { wraps: 0, max: 0 });
    let last = a.currentTime;
    const tick = () => {
      if (a.currentTime < last - 0.5) seen.wraps++;
      last = a.currentTime;
      seen.max = Math.max(seen.max, last);
      requestAnimationFrame(tick);
    };
    tick();
  });
  const seen = () => page.evaluate(() => (window as Window & { __loop?: { wraps: number; max: number } }).__loop!);
  await page.getByRole("button", { name: /^Play v/ }).click();
  await page.getByLabel("Comment", { exact: true }).pressSequentially("Hear the chorus again", { delay: 100 });
  await expect.poll(async () => (await seen()).wraps, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  expect((await seen()).max).toBeLessThan(end + 0.25);
  expect(await audioPaused(page)).toBe(false);
  // The wraps left the draft where it was marked.
  expect(Number(await pin.getAttribute("data-at-ms")) / 1000).toBe(at);

  // Posting keeps the loop going; the posted comment's own control shows it, and turns it off and on.
  if (await page.getByLabel("Your name").count()) await page.getByLabel("Your name").fill("R.G.");
  await page.getByRole("button", { name: "Post comment" }).click();
  const own = page.getByRole("region", { name: "Comments" }).getByRole("button", { name: /^Loop 0:4\d–0:4\d$/ });
  await expect(own).toHaveAttribute("aria-pressed", "true");
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  await own.click();
  await expect(loop).toHaveAttribute("aria-pressed", "false");
  await own.click();
  await expect(loop).toHaveAttribute("aria-pressed", "true");

  // A seek outside the range turns Loop off; Escape clears the range too.
  await wave.click({ position: { x: (await wave.boundingBox())!.width * 0.1, y: 40 } });
  await expect(loop).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => audioTime(page)).toBeLessThan(20);
  await loop.click();
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(loop).toHaveAttribute("aria-pressed", "false");
  await expect(loop).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("draft-range")).toHaveCount(0);
});
