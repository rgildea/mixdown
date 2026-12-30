import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares } from "./share";

// Exporting comments as DAW markers (#430). The files' details are unit tests (unit/marker-rules.spec.ts).

const comments = (page: Page) => page.getByRole("region", { name: "Comments" });
const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Export comments" });

/** Posts through the composer: at the playhead, or on the whole mix. */
async function post(page: Page, text: string, wholeMix = false) {
  const composer = page.getByLabel("Comment", { exact: true });
  await composer.focus();
  await expect(page.getByTestId("draft-time")).toBeVisible();
  if (wholeMix) await page.getByRole("button", { name: /^Remove timestamp / }).click();
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G.");
  await composer.fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(comments(page).getByRole("listitem").filter({ hasText: text })).toHaveCount(1);
}

/** Presses Export in the open dialog; returns the saved file's name and bytes. */
async function exported(page: Page) {
  const saved = page.waitForEvent("download");
  await dialogOf(page).getByRole("button", { name: "Export", exact: true }).click();
  const download = await saved;
  await expect(dialogOf(page)).toBeHidden();
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

test("the studio exports the comments on show as MIDI, plain text and CSV; a client sees no Export… (#430)", async ({ page, browser }) => {
  const title = `Export ${Date.now()}`;
  const { sharePath } = await engineerShares(page, title);
  // Nothing to export yet.
  await expect(comments(page)).toContainText("No comments yet.");
  await expect(comments(page).getByRole("button", { name: "Export…" })).toHaveCount(0);
  await post(page, "Kick is late");
  await post(page, "Love the whole thing", true);

  // MIDI, the default, needs the tempo.
  await comments(page).getByRole("button", { name: "Export…" }).click();
  const dialog = dialogOf(page);
  await expect(dialog).toContainText("1 marker. 1 comment without a time is only in the plain text list.");
  await expect(dialog).toContainText("Markers in a MIDI file need one steady tempo.");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toContainText("Enter the session's tempo, from 20 to 300 BPM.");
  await expect(dialog.getByLabel("Session tempo (BPM)")).toBeFocused();
  await dialog.getByLabel("Session tempo (BPM)").fill("120");
  await dialog.getByLabel("Mix starts at").fill("0:04.5");
  const midi = await exported(page);
  expect(midi.name).toBe(`${title} v1 comments.mid`);
  expect(midi.bytes.toString("latin1", 0, 4)).toBe("MThd");
  // 500,000 µs a beat, then the marker 4.5 s in: 9 beats of 480 ticks (4,320, in MIDI's 7-bit bytes).
  expect(midi.bytes.subarray(22, 29).toString("hex")).toBe("00ff510307a120");
  expect(midi.bytes.subarray(29, 33).toString("hex")).toBe("a160ff06");
  expect(midi.bytes.toString("latin1")).toContain(": Kick is late");
  expect(midi.bytes.toString("latin1")).not.toContain("Love the whole thing");

  // What was typed stays; the text and CSV times move with the start too.
  await comments(page).getByRole("button", { name: "Export…" }).click();
  await dialog.getByRole("radio", { name: /^CSV for REAPER/ }).check();
  await expect(dialog.getByLabel("Session tempo (BPM)")).toHaveCount(0);
  await expect(dialog.getByLabel("Mix starts at")).toHaveValue("0:04.5");
  const csv = await exported(page);
  expect(csv.name).toBe(`${title} v1 comments.csv`);
  expect(csv.bytes.toString()).toMatch(/^#,Name,Start,End,Length\nM1,"[^"]+: Kick is late",0:04\.500,,\n$/);

  await comments(page).getByRole("button", { name: "Export…" }).click();
  await dialog.getByRole("radio", { name: /^Plain text/ }).check();
  const text = await exported(page);
  expect(text.name).toBe(`${title} v1 comments.txt`);
  expect(text.bytes.toString()).toMatch(/\nWhole mix {2}.+: Love the whole thing\n0:04 {2}.+: Kick is late\n$/);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(comments(client)).toContainText("Kick is late");
  await expect(client.getByRole("button", { name: "Export…" })).toHaveCount(0);
  await ctx.close();
});
