import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares, revokeProjectLink, wav } from "./share";
import { uploadNextVersion } from "./projects";
import { commentActionCalls, replayAction, type ActionCall } from "./tamper";

// Comment edit, delete and resolve (ADR 0013; #121, #122, #115). The UI shows links only where the rules allow;
// the "server refuses" tests call the Server Actions directly, as a tampering browser could.

/** Opens the share link in a fresh browser and lands on the review page. */
async function openAsClient(page: Page, sharePath: string) {
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen" }).click();
  await expect(page).toHaveURL(/\/review\//);
}

/** Posts a comment at the playhead through the composer, giving a name if asked for one. Returns its row. */
async function post(page: Page, text: string, name = "R.G.") {
  const composer = page.getByLabel("Comment", { exact: true });
  await composer.focus();
  await expect(page.getByTestId("draft-time")).toBeVisible(); // the draft is open, so the name field is decided
  const nameField = page.getByLabel("Your name");
  if (await nameField.isVisible()) await nameField.fill(name);
  await composer.fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  const posted = comments(page).filter({ hasText: text });
  await expect(posted).toHaveCount(1);
  // By id: while it's being edited, its text is in a textarea, which hasText doesn't see.
  return page.locator(`[data-comment-id="${await posted.getAttribute("data-comment-id")}"]`);
}

const comments = (page: Page) => page.getByRole("region", { name: "Comments" }).getByRole("listitem");
const row = (page: Page, text: string) => comments(page).filter({ hasText: text });

const NOT_ALLOWED = "You can't change this comment any more. It may have been deleted, or your link was revoked.";

/** Replays a captured comment action as `page`'s session and returns its error ("ok" if it worked). */
async function call(page: Page, action: ActionCall, args: object) {
  const r = (await replayAction(page.request, action, [args])) as { ok: boolean; error?: string };
  return r.ok ? "ok" : r.error;
}

test("a client edits their comment; the engineer sees the new text marked edited", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Edit ${Date.now()}`);
  await post(page, "Engineer note");

  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  const mine = await post(client, "Kick too loud", "C.S.");

  // A client gets actions on their own comment only.
  await expect(row(client, "Engineer note").getByRole("button", { name: /^(Edit|Resolve|Delete)$/ })).toHaveCount(0);

  await mine.getByRole("button", { name: "Edit" }).click();
  const box = mine.getByLabel("Comment text");
  await expect(box).toBeFocused();
  await expect(mine.getByRole("button", { name: "Save" })).toBeDisabled(); // unchanged
  await box.fill("   ");
  await expect(mine.getByRole("button", { name: "Save" })).toBeDisabled(); // empty
  // Esc cancels and keeps the old text.
  await box.fill("something else");
  await box.press("Escape");
  await expect(mine).toContainText("Kick too loud");

  await mine.getByRole("button", { name: "Edit" }).click();
  await mine.getByLabel("Comment text").fill("Kick a touch too loud");
  await mine.getByLabel("Comment text").press("ControlOrMeta+Enter");
  const edited = row(client, "Kick a touch too loud");
  await expect(edited).toContainText("· edited");
  await expect(edited.getByLabel("Comment text")).toHaveCount(0);

  await page.goto(trackUrl);
  const seen = row(page, "Kick a touch too loud");
  await expect(seen).toContainText("· edited");
  await expect(seen).toContainText("C.S.");
  // The engineer never edits a client's words, but can resolve and delete them.
  await expect(seen.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(seen.getByRole("button", { name: "Resolve" })).toBeVisible();
  await expect(seen.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(row(page, "Engineer note").getByRole("button", { name: "Edit" })).toBeVisible();
  await ctx.close();
});

test("a client resolves their comment once a newer version is up; the engineer sees it resolved, hides it, and reopens it", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Resolve ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  // A timed comment, so it has a pin.
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(5);
  await client.locator("audio").evaluate((a: HTMLAudioElement) => (a.currentTime = 2));
  const mine = await post(client, "Snare reverb too long", "C.S.");
  await post(client, "Love the chorus");

  // #249: a fresh comment on the current version offers Edit and Delete, not Resolve (nobody has acted on it yet).
  await expect(mine.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Resolve" })).toHaveCount(0);
  // The engineer can resolve it right away.
  await page.reload();
  await expect(row(page, "Snare reverb too long").getByRole("button", { name: "Resolve" })).toBeVisible();

  // Once v2 is up, v1 is an older version: there the client can say "fixed".
  await uploadNextVersion(page, 2, { name: "fixed reverb.wav", mimeType: "audio/wav", buffer: wav(6) });
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("fixed reverb.wav", { timeout: 30_000 });
  await client.reload();
  await expect(client.getByRole("button", { name: /^Mix version: v2\b/ })).toBeVisible();
  await client.getByRole("button", { name: /^Mix version/ }).click();
  await client.getByRole("option", { name: /^v1\b/ }).click();
  await expect(client).toHaveURL(/[?&]v=1$/);

  await mine.getByRole("button", { name: "Resolve" }).click();
  await expect(mine.getByTestId("resolved-flag")).toHaveText("Resolved by C.S.");
  await expect(mine.getByRole("button", { name: "Reopen" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Edit" })).toHaveCount(0); // reopen to edit

  await page.goto(`${trackUrl}&v=1`);
  const seen = row(page, "Snare reverb too long");
  await expect(seen.getByTestId("resolved-flag")).toHaveText("Resolved by C.S.");
  await expect(page.locator("[data-testid=comment-pin][data-resolved]")).toHaveCount(1);

  // Show resolved off hides it and its pin, and says so.
  await page.getByTestId("show-resolved").click();
  await expect(seen).toHaveCount(0);
  await expect(page.locator("[data-testid=comment-pin][data-resolved]")).toHaveCount(0);
  await expect(page.getByText("1 resolved comment hidden")).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(seen).toHaveCount(1);

  await seen.getByRole("button", { name: "Reopen" }).click();
  await expect(seen.getByTestId("resolved-flag")).toHaveCount(0);
  await client.reload();
  await expect(row(client, "Snare reverb too long").getByRole("button", { name: "Resolve" })).toBeVisible();
  await ctx.close();
});

test("a client deletes their comment and the engineer deletes a client's; both go for everyone", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Delete ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  const first = await post(client, "Typo comment", "C.S.");
  await post(client, "Bass is muddy");

  // Delete asks first; Esc cancels.
  await first.getByRole("button", { name: "Delete" }).click();
  await expect(first).toContainText("Delete this comment for everyone?");
  await page.keyboard.press("Escape"); // other page: nothing happens there
  await client.keyboard.press("Escape");
  await expect(first).not.toContainText("Delete this comment for everyone?");
  await first.getByRole("button", { name: "Delete" }).click();
  await first.getByRole("button", { name: "Delete" }).click(); // the confirm strip's button
  await expect(row(client, "Typo comment")).toHaveCount(0);

  await page.goto(trackUrl);
  await expect(row(page, "Typo comment")).toHaveCount(0);
  const muddy = row(page, "Bass is muddy");
  await muddy.getByRole("button", { name: "Delete" }).click();
  await muddy.getByRole("button", { name: "Delete" }).click();
  await expect(muddy).toHaveCount(0);
  await page.reload();
  await expect(row(page, "Bass is muddy")).toHaveCount(0);

  await client.reload();
  await expect(comments(client)).toHaveCount(0);
  await ctx.close();
});

test("the server refuses changes the rules don't allow (another client, the studio editing)", async ({ page, browser }) => {
  const { trackUrl, projectUrl, sharePath } = await engineerShares(page, `Refuse ${Date.now()}`);
  const { ctx, page: carol } = await clientPage(browser);
  await openAsClient(carol, sharePath);
  const mine = await post(carol, "Carol's note", "C.S.");
  const id = (await mine.getAttribute("data-comment-id"))!;
  const { change, remove } = await commentActionCalls(carol, mine);

  // Another client on the same track: no edit, resolve or delete on Carol's comment.
  const { ctx: ctx2, page: erin } = await clientPage(browser);
  await openAsClient(erin, sharePath);
  await expect(row(erin, "Carol's note").getByRole("button", { name: /^(Edit|Resolve|Delete)$/ })).toHaveCount(0);
  expect(await call(erin, change, { commentId: id, action: "edit", body: "hijacked" })).toBe(NOT_ALLOWED);
  expect(await call(erin, change, { commentId: id, action: "resolve" })).toBe(NOT_ALLOWED);
  expect(await call(erin, remove, { commentId: id })).toBe(NOT_ALLOWED);

  // The studio may not change a client's words.
  await page.goto(trackUrl);
  expect(await call(page, change, { commentId: id, action: "edit", body: "rewritten" })).toBe(NOT_ALLOWED);

  // Positive control: the same replay works as Carol on her own spare comment, so the refusals above are the rules.
  const spare = await post(carol, "Spare note");
  expect(await call(carol, remove, { commentId: (await spare.getAttribute("data-comment-id"))! })).toBe("ok");
  await carol.reload();
  await expect(row(carol, "Spare note")).toHaveCount(0);

  await carol.reload();
  const after = row(carol, "Carol's note");
  await expect(after).toHaveCount(1);
  await expect(after).not.toContainText("· edited");
  await expect(after.getByTestId("resolved-flag")).toHaveCount(0);

  // Once the link is revoked, Carol can't change her own comment either.
  await revokeProjectLink(page, projectUrl);
  expect(await call(carol, change, { commentId: id, action: "edit", body: "after revoke" })).toBe(NOT_ALLOWED);
  expect(await call(carol, change, { commentId: id, action: "resolve" })).toBe(NOT_ALLOWED);
  expect(await call(carol, remove, { commentId: id })).toBe(NOT_ALLOWED);
  await page.goto(trackUrl);
  const kept = row(page, "Carol's note");
  await expect(kept).toHaveCount(1);
  await expect(kept).not.toContainText("· edited");
  await expect(kept.getByTestId("resolved-flag")).toHaveCount(0);
  await ctx.close();
  await ctx2.close();
});
