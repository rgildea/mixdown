import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { addTrack as addTrackOnPage, newProject, trackIdOf, uploadNextVersion } from "./projects";
import { wavHeader } from "./share";

// Gapless joins (#658, ADR 0029): spike #609's join check, on the real page. One unbroken 441 Hz tone is cut into two
// tracks at a sample boundary; a perfect join plays it on with no silence and no click. The deck hands the first track
// over from its <audio> to its decoded copy, then starts the second on the sample the first ends.

test.describe.configure({ mode: "parallel" });

const RATE = 44_100;

/** `seconds` of the tone from `fromSample` on (16-bit stereo WAV, half scale): two of these cut one tone in two. */
function tone(fromSample: number, seconds: number): Buffer {
  const frames = RATE * seconds;
  const b = Buffer.alloc(44 + frames * 4);
  wavHeader(frames * 4, 2, RATE, 16).copy(b);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * (fromSample + i)) / 100) * 16_383);
    b.writeInt16LE(v, 44 + i * 4);
    b.writeInt16LE(v, 46 + i * 4);
  }
  return b;
}

async function addTrack(page: Page, path: string, title: string, file: Buffer) {
  await page.goto(path);
  await addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: file });
  return trackIdOf(page.url());
}

type Deck = { getSnapshot(): { audio: { paused: boolean; currentTime: number; duration: number; output?: AudioNode; versionId?: string } } };
type Win = Window & { __mixdownDeck?: Deck; __rec?: Float32Array[]; __recNode?: AudioWorkletNode };

/** True once what's audible is the decoded play-through (it has a Web Audio output), not the <audio>. */
const decoded = (page: Page) => page.evaluate(() => Boolean((window as Win).__mixdownDeck?.getSnapshot().audio.output));

/**
 * Logs every Web Audio source start and stop with the audio clock, so a failed join check says what played when (it
 * found #798: the next track stopped just after the join and started over, 30 ms late).
 */
async function logSources(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __sources: string[] };
    w.__sources = [];
    const t = (n: number | undefined) => (n === undefined ? "-" : n.toFixed(4));
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, when?: number, offset?: number, duration?: number) {
      w.__sources.push(`start at ${t(when)} (now ${t(this.context.currentTime)}) from ${t(offset)} for ${t(duration)} of ${t(this.buffer?.duration)}`);
      return start.call(this, when, offset, duration);
    };
    const stop = AudioScheduledSourceNode.prototype.stop;
    AudioScheduledSourceNode.prototype.stop = function (this: AudioScheduledSourceNode, when?: number) {
      w.__sources.push(`stop at ${t(when)} (now ${t(this.context.currentTime)})`);
      return stop.call(this, when);
    };
  });
}
const sourceLog = (page: Page) => page.evaluate(() => (window as unknown as { __sources: string[] }).__sources.join("\n"));

/** Records what the decoded play-through plays (its output, before the fade and the volume), first channel. */
async function startRecording(page: Page) {
  await page.evaluate(async () => {
    const w = window as Win;
    const out = w.__mixdownDeck!.getSnapshot().audio.output!;
    const ctx = out.context as AudioContext;
    const src = `class R extends AudioWorkletProcessor { process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice()); return true; } } registerProcessor("e2e-rec", R);`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    const node = new AudioWorkletNode(ctx, "e2e-rec");
    w.__rec = [];
    node.port.onmessage = (e: MessageEvent<Float32Array>) => w.__rec!.push(e.data);
    out.connect(node);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(ctx.destination);
    w.__recNode = node;
  });
}

/** Stops recording; returns the longest silence in samples and the biggest step against a clean tone's. */
function measure(page: Page) {
  return page.evaluate(() => {
    const w = window as Win;
    w.__recNode!.port.onmessage = null;
    const blocks = w.__rec!;
    const x = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
    let o = 0;
    for (const b of blocks) x.set(b, (o += b.length) - b.length);
    const rate = w.__recNode!.context.sampleRate;
    // Only where the tone plays: from its first sound to its last.
    let first = 0;
    while (first < x.length && Math.abs(x[first]) < 0.01) first++;
    let last = x.length - 1;
    while (last > first && Math.abs(x[last]) < 0.01) last--;
    let silence = 0;
    let run = 0;
    let jump = 0;
    let peak = 0;
    for (let i = first; i <= last; i++) {
      run = Math.abs(x[i]) < 0.005 ? run + 1 : 0;
      silence = Math.max(silence, run);
      if (i > first) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
      peak = Math.max(peak, Math.abs(x[i]));
    }
    // A clean tone's biggest step: its slope at the zero crossing, one sample apart.
    const clean = 2 * peak * Math.sin((Math.PI * 441) / rate);
    return { silenceMs: (silence / rate) * 1000, jump: jump / clean, playedMs: ((last - first) / rate) * 1000 };
  });
}

test("an album joins on the sample: the first track hands over to its decoded copy, the next starts where it ends", async ({ page }) => {
  const stamp = Date.now();
  await logSources(page);
  await signIn(page, DEV);
  const path = await newProject(page, `Gapless ${stamp}`);
  const trackA = await addTrack(page, path, `Segue A ${stamp}`, tone(0, 4));
  const trackB = await addTrack(page, path, `Segue B ${stamp}`, tone(RATE * 4, 3));

  await page.goto(`${path}?track=${trackA}`);
  // B's page is rendered ahead while A plays (#684): a full RSC request (a link's partial prefetch carries
  // next-router-prefetch) within 3 s of Play, long before A's 4 s run out and the join's own navigation could be one.
  // Next prefetches only in a production build (E2E_SERVER=start, as in CI).
  let fullRenders = 0;
  page.on("request", (r) => {
    const h = r.headers();
    if (r.url().includes(`track=${trackB}`) && h["rsc"] === "1" && h["next-router-prefetch"] === undefined) fullRenders++;
  });
  await page.getByTestId("play-pause").click();
  if (process.env.E2E_SERVER === "start") await expect.poll(() => fullRenders, { timeout: 3_000 }).toBeGreaterThan(0);
  // The hand-over: the deck now plays A's decoded copy, and the element has stopped.
  await expect.poll(() => decoded(page), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.paused)).toBe(true);

  // Near A's end (a seek restarts the copy from memory), then record across the join.
  await page.evaluate(() => {
    const a = (window as Win).__mixdownDeck!.getSnapshot().audio;
    a.currentTime = a.duration - 1;
  });
  await page.waitForTimeout(150);
  await startRecording(page);
  await expect(page).toHaveURL(`${path}?track=${trackB}`, { timeout: 5_000 });
  await expect(page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: `Segue B ${stamp}`, exact: true })).toHaveAttribute("aria-current", "true");
  await page.waitForTimeout(700);
  const m = await measure(page);
  expect(m.playedMs).toBeGreaterThan(1000);
  expect(m.silenceMs, await sourceLog(page)).toBeLessThan(0.5); // a tone's zero crossing, never a gap
  expect(m.jump).toBeLessThan(1.5); // no click
  expect(await page.evaluate(() => (window as Win).__mixdownDeck!.getSnapshot().audio.paused)).toBe(false);
});

test("a seek, a pause and Play keep the decoded copy: it plays on from memory", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Gapless seek ${stamp}`);
  const trackA = await addTrack(page, path, `Seek A ${stamp}`, tone(0, 6));
  await addTrack(page, path, `Seek B ${stamp}`, tone(0, 3));

  await page.goto(`${path}?track=${trackA}`);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => decoded(page), { timeout: 10_000 }).toBe(true);
  // A seek inside the playing track keeps the decoded copy: it plays on from there at once.
  await page.evaluate(() => ((window as Win).__mixdownDeck!.getSnapshot().audio.currentTime = 1));
  await expect.poll(() => decoded(page)).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as Win).__mixdownDeck!.getSnapshot().audio.currentTime))
    .toBeGreaterThan(1.2);
  // Pause and play keep it too.
  await page.getByTestId("play-pause").click();
  await expect.poll(() => page.evaluate(() => (window as Win).__mixdownDeck!.getSnapshot().audio.paused)).toBe(true);
  expect(await decoded(page)).toBe(true);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => page.evaluate(() => (window as Win).__mixdownDeck!.getSnapshot().audio.paused)).toBe(false);
});

test("a version picked in the player still hands over to its decoded copy (#878)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Gapless pick ${stamp}`);
  const trackA = await addTrack(page, path, `Pick A ${stamp}`, tone(0, 8));
  await addTrack(page, path, `Pick B ${stamp}`, tone(0, 3));
  await page.goto(`${path}?track=${trackA}`);
  await uploadNextVersion(page, 2, { name: "second.wav", mimeType: "audio/wav", buffer: tone(0, 9) }, `Pick A ${stamp}`);
  const picker = page.getByRole("button", { name: /^Mix version/ });
  await expect(picker).toHaveAccessibleName(/^Mix version: v2\b/, { timeout: 30_000 });
  await page.reload();
  await picker.click();
  await page.getByRole("option", { name: /^v1\b/ }).click();
  await expect(picker).toHaveAccessibleName(/^Mix version: v1\b/);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => decoded(page), { timeout: 10_000 }).toBe(true);
});

test("a seek on the decoded copy moves an open comment to where it landed, paused and playing (#951)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Gapless draft ${stamp}`);
  const trackA = await addTrack(page, path, `Draft A ${stamp}`, tone(0, 30));
  await addTrack(page, path, `Draft B ${stamp}`, tone(0, 3));

  await page.goto(`${path}?track=${trackA}`);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => decoded(page), { timeout: 10_000 }).toBe(true);
  const paused = () => page.evaluate(() => (window as Win).__mixdownDeck!.getSnapshot().audio.paused);
  await page.getByTestId("play-pause").click();
  await expect.poll(paused).toBe(true);

  await page.getByLabel("Comment", { exact: true }).focus();
  const draftTime = page.getByTestId("draft-time");
  await expect(draftTime).toContainText(/0:0\d/);
  const clickAt = async (fraction: number) => {
    const wave = page.getByTestId("waveform");
    const box = (await wave.boundingBox())!;
    await wave.click({ position: { x: box.width * fraction, y: box.height / 2 } });
  };
  await clickAt(0.5);
  await expect(draftTime).toContainText(/0:1[45]/);

  await page.getByTestId("play-pause").click();
  await expect.poll(paused).toBe(false);
  await clickAt(0.7);
  await expect(draftTime).toContainText(/0:2[01]/);
  expect(await paused()).toBe(false);
  expect(await decoded(page)).toBe(true);
});
