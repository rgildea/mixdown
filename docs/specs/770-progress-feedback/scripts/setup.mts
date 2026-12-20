// #770 mockup setup: signs eng770 in (state.json) and makes two projects with uploaded tracks (paths.json).
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { writeFileSync } from "node:fs";
const B = "http://localhost:3000", MP = "http://127.0.0.1:55324", EMAIL = "eng770@example.test";
const AUDIO = ["Song 1.wav", "Song 2.wav", "Song 3.wav"].map((f) => "/tmp/s770/audio/" + f);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await ctx.newPage();
await fetch(`${MP}/api/v1/messages`, { method: "DELETE" });
await page.goto(B + "/login");
await page.getByLabel("Email").fill(EMAIL);
await page.getByRole("button", { name: "Send magic link" }).click();
await page.getByRole("status").waitFor();
let link = "";
for (let i = 0; i < 30 && !link; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const m = await (await fetch(`${MP}/api/v1/message/latest`)).json().catch(() => null);
  link = m?.HTML?.match(/href="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&") ?? "";
}
await page.goto(link);
await page.waitForURL(/\/projects/);
await ctx.storageState({ path: "/tmp/s770/state.json" });
const paths: Record<string, string> = {};
for (const [title, files] of [["Harbour lights", AUDIO.slice(0, 1)], ["Night drive", AUDIO]] as const) {
  await page.goto(B + "/projects");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByTestId("add-files-input").setInputFiles([...files]);
  await page.waitForFunction(() => !document.body.innerText.includes("Checking the files"));
  if (files.length > 1) {
    const boxes = dialog.getByRole("list", { name: "Tracks" }).getByRole("textbox");
    const names = ["Headlights", "Overpass", "Long way round"];
    for (let i = 0; i < 3; i++) await boxes.nth(i).fill(names[i]);
  }
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Artist").fill("The Low Hours");
  await dialog.getByRole("button", { name: /Create project/ }).click();
  await page.waitForURL(/\?track=/);
  paths[title] = new URL(page.url()).pathname;
  await page.waitForFunction(() => !/Uploading|Preparing|Finishing|Making a playback/.test(document.body.innerText), null, { timeout: 180000 });
}
writeFileSync("/tmp/s770/paths.json", JSON.stringify(paths));
console.log(paths);
await browser.close();
