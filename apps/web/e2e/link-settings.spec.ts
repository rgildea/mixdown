import { expect, test, type Page } from "@playwright/test";
import { clientPage, createLinkIn, createProjectLink, engineerShares, openShare, revokeProjectLink } from "./share";
import { trackIdOf } from "./projects";
import { adminActiveLinkCount, adminCreateTrack, captureAction, commentActionCalls, recordActions, replayAction } from "./tamper";
import { signIn } from "./mailpit";
import { DEV } from "./users";

// The review link's settings (#230, mockup A; rows since #619): a message to the client and a Comments and reviews
// switch in the Share dialog, set before the link exists (sent with Create link) or on it. The message shows under the project title on the review page; the switch off (#639) turns the client's composer
// into a line, leaves earlier comments read only and takes the review card away. The server refuses a client's comment
// and review (tamper tests).

/** The Share dialog (#463), opened if it isn't already. */
const shareCard = (page: Page) => openShare(page);
const comments = (page: Page) => page.getByRole("region", { name: "Comments" }).getByRole("listitem");

async function openAsClient(page: Page, sharePath: string) {
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
}

/** The Message row (#619): Add or Edit opens it in place; Save message closes it on the saved value. */
async function saveMessage(page: Page, text: string) {
  const row = (await shareCard(page)).getByTestId("link-message");
  await row.getByRole("button", { name: /^(Add a|Edit the) message$/ }).click();
  await row.getByLabel(/^Message to /).fill(text);
  await row.getByRole("button", { name: "Save message" }).click();
  // Closed again, focus back on the row's action, the value in the row.
  await expect(row.getByRole("button", { name: /^(Add a|Edit the) message$/ })).toBeFocused();
  if (text.trim()) await expect(row.getByTestId("link-message-value")).toContainText(text.trim().split("\n")[0]);
  else await expect(row.getByTestId("link-message-value")).toHaveText("None");
}

/** The message the row holds, read from its open editor (then closed with Cancel). */
async function messageIn(page: Page) {
  const row = (await shareCard(page)).getByTestId("link-message");
  await row.getByRole("button", { name: /^(Add a|Edit the) message$/ }).click();
  const value = await row.getByLabel(/^Message to /).inputValue();
  await row.getByRole("button", { name: "Cancel" }).click();
  return value;
}

test("the studio's message shows to the client under the title, belongs to its link, and can be removed", { tag: "@webkit" }, async ({
  page,
  browser,
}) => {
  const title = `Message ${Date.now()}`;
  const { projectUrl, sharePath } = await engineerShares(page, title);
  const row = (await shareCard(page)).getByTestId("link-message");
  await expect(row.getByTestId("link-message-value")).toHaveText("None");
  await row.getByRole("button", { name: "Add a message" }).click();
  await expect(row.getByTestId("message-count")).toHaveText("0 / 500");
  await row.getByRole("button", { name: "Cancel" }).click();
  await saveMessage(page, "  J., one review for the band please.\nHeadphones first.  ");
  await page.reload();
  expect(await messageIn(page)).toBe("J., one review for the band please.\nHeadphones first.");

  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  const message = client.getByRole("region", { name: "Message from the studio" });
  await expect(message).toContainText("J., one review for the band please.");
  // Line breaks kept (plain text, pre-wrap).
  expect(await message.locator("p").last().evaluate((p) => (p as HTMLElement).innerText)).toBe(
    "J., one review for the band please.\nHeadphones first.",
  );

  // Saving it empty removes it: no card.
  await saveMessage(page, "");
  await client.reload();
  await expect(client.getByRole("heading", { name: title })).toBeVisible();
  await expect(message).toHaveCount(0);

  // Each link has its own (RG): a new link starts with no message and comments on.
  await saveMessage(page, "For the old link only");
  await (await shareCard(page)).getByRole("switch", { name: "Comments and reviews" }).click();
  await expect((await shareCard(page)).getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "false");
  await revokeProjectLink(page, projectUrl);
  const next = await createProjectLink(page);
  await expect((await shareCard(page)).getByTestId("link-message-value")).toHaveText("None");
  await expect((await shareCard(page)).getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "true");
  const { ctx: ctx2, page: second } = await clientPage(browser);
  await openAsClient(second, next.sharePath);
  await expect(second.getByRole("heading", { name: title })).toBeVisible();
  await expect(second.getByRole("region", { name: "Message from the studio" })).toHaveCount(0);
  await expect(second.getByLabel("Comment", { exact: true })).toBeVisible();
  await ctx.close();
  await ctx2.close();
});

test("comments and reviews off: the composer is a line, earlier comments are read only, no review, and the server refuses both", async ({
  page,
  browser,
}) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Comments off ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);

  // A comment from before the switch: its post is recorded, to replay once comments are off.
  const posts = recordActions(client);
  const composer = client.getByLabel("Comment", { exact: true });
  await composer.focus();
  await client.getByLabel("Your name").fill("C.S.");
  await composer.fill("Intro feels long");
  await client.getByRole("button", { name: "Post comment" }).click();
  const mine = comments(client).filter({ hasText: "Intro feels long" });
  await expect(mine.getByRole("button", { name: "Delete" })).toBeVisible();
  const commentId = (await mine.getAttribute("data-comment-id"))!;
  const postCall = posts.at(-1)!;
  // By id: while it's being edited, its text is in a textarea, which hasText doesn't see.
  const { change, remove } = await commentActionCalls(client, client.locator(`[data-comment-id="${commentId}"]`));
  // And a review, captured, never sent: an approval of the one track.
  const review = client.getByRole("region", { name: "Your review", exact: true });
  await client.getByRole("group", { name: /^Your review of / }).getByRole("button", { name: "Approve", exact: true }).click();
  await review.getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  const submitCall = await captureAction(client, () => dialog.getByRole("button", { name: "Send review" }).click());
  // Sent for real by replaying it while the switch is on, so the track has a status to keep showing once it's off.
  const projectId = new URL(client.url()).pathname.split("/")[2];
  const reviewArgs = [
    projectId,
    {
      verdicts: [
        {
          trackId: trackIdOf(trackUrl),
          versionId: (await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id"))!,
          verdict: "approve",
        },
      ],
      note: "",
      name: "C.S.",
    },
  ];
  expect(await replayAction(client.request, submitCall, reviewArgs)).toMatchObject({ ok: true });
  // A real send clears the draft (the capture stopped this one), or the page would still show it as unsent.
  await client.evaluate((key) => localStorage.removeItem(key), `mixdown:review:${projectId}`);
  await client.reload();

  // The studio turns comments off: the switch saves on change.
  const toggle = (await shareCard(page)).getByRole("switch", { name: "Comments and reviews" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(toggle).toBeEnabled();
  await page.reload();
  await expect((await shareCard(page)).getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "false");

  await client.reload();
  await expect(client.getByTestId("comments-off")).toHaveText("Comments and reviews are off for this link.");
  // Listening only (#639): no review card, no verdicts.
  await expect(client.getByRole("region", { name: "Your review", exact: true })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  // A single has no sheet, so its status stays in view, read only: the approval, with no Withdraw.
  await expect(client.getByLabel("Status", { exact: true })).toContainText("Approved");
  await expect(client.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
  await expect(client.getByLabel("Comment", { exact: true })).toHaveCount(0);
  await expect(mine).toBeVisible(); // still there, read only
  await expect(mine.getByRole("button", { name: /^(Edit|Resolve|Reopen|Delete)$/ })).toHaveCount(0);

  // A tampering browser: posting, editing and deleting are refused by the database.
  const versionId = (await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id"))!;
  const res = await replayAction(client.request, postCall, [
    { trackId: trackIdOf(trackUrl), versionId, atMs: null, body: "Sneaky", authorName: "C.S." },
  ]);
  expect(res).toEqual({ ok: false, error: "Comments and reviews are off for this link." });
  expect(await replayAction(client.request, submitCall, reviewArgs)).toEqual({
    ok: false,
    error: "Comments and reviews are off for this link.",
  });
  const edit = await replayAction(client.request, change, [{ commentId, action: "edit", body: "Changed" }]);
  expect(edit).toMatchObject({ ok: false });
  const del = await replayAction(client.request, remove, [{ commentId }]);
  expect(del).toMatchObject({ ok: false });
  await client.reload();
  await expect(comments(client)).toHaveCount(1);
  await expect(mine).toContainText("Intro feels long");

  // The studio still comments, and the client sees it.
  await page.goto(trackUrl);
  await page.getByLabel("Comment", { exact: true }).focus();
  await expect(page.getByTestId("draft-time")).toBeVisible(); // the draft is open, so the name field is decided
  if (await page.getByLabel("Your name").isVisible()) await page.getByLabel("Your name").fill("R.G.");
  await page.getByLabel("Comment", { exact: true }).fill("Backing vocals up 2 dB");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(comments(page).filter({ hasText: "Backing vocals up 2 dB" })).toBeVisible();
  await client.reload();
  await expect(comments(client).filter({ hasText: "Backing vocals up 2 dB" })).toBeVisible();

  // On again: the composer and the client's own actions are back.
  await (await shareCard(page)).getByRole("switch", { name: "Comments and reviews" }).click();
  await expect((await shareCard(page)).getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "true");
  await expect((await shareCard(page)).getByRole("switch", { name: "Comments and reviews" })).toBeEnabled();
  await client.reload();
  await expect(client.getByLabel("Comment", { exact: true })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Delete" })).toBeVisible();
  // The review is back too: sent, with Change (withdrawing lives there, #624).
  await expect(client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Change" })).toBeVisible();
  await ctx.close();
});

test("the link's settings can be set before it exists and go with Create link (#619)", { tag: "@webkit" }, async ({ page, browser }) => {
  await signIn(page, DEV);
  const title = `Before ${Date.now()}`;
  const track = await adminCreateTrack(DEV, title);
  await page.goto(`/projects/${track.project_id}`);
  const panel = await openShare(page);
  const rows = panel.getByRole("region", { name: "This link" });
  const rowsTop = async () => (await rows.boundingBox())!.y;
  const before = await rowsTop();

  // Every row is there before the link, as a draft; Cancel, not Done.
  await expect(panel.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Done" })).toHaveCount(0);
  await saveMessage(page, "Draft note for the first visit");
  await rows.getByRole("switch", { name: "Comments and reviews" }).click();
  await expect(rows.getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "false");
  // A row open with typed text holds Create link back, so the password can't be left behind (#762 review).
  await rows.getByRole("button", { name: "Add a password" }).click();
  await rows.getByLabel("Password").fill("paper-lanterns-draft");
  await expect(panel.getByRole("button", { name: "Create link" })).toBeDisabled();
  await expect(panel.getByTestId("no-link")).toContainText("Save or cancel the row you're editing");
  await rows.getByRole("button", { name: "Set password" }).click();
  await expect(panel.getByTestId("no-link")).toContainText("No link yet.");
  await expect(rows.getByTestId("link-password-value")).toHaveText("On");
  await rows.getByRole("button", { name: "Set a closing date" }).click();
  const day = new Date(Date.now() + 5 * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  await rows.getByLabel("Closes").fill(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`);
  await rows.getByRole("button", { name: "Save date" }).click();
  await expect(rows.getByTestId("link-closes-value")).toContainText("End of");
  // Nothing was made yet: the draft lives only in the dialog.
  expect(await adminActiveLinkCount(track.project_id)).toBe(0);

  await createLinkIn(panel);
  await expect(panel.getByLabel("Share link")).toHaveValue(/\/s\//);
  // Copy link is the amber action now, and has focus; nothing below moved.
  await expect(panel.getByRole("button", { name: "Copy link" })).toBeFocused();
  // (It moved ~460 px before #619; now only the slot's own height changes.)
  expect(Math.abs((await rowsTop()) - before)).toBeLessThan(40);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;

  // Saved on the link: after a reload too.
  await page.reload();
  const again = await openShare(page);
  await expect(again.getByTestId("link-message-value")).toContainText("Draft note for the first visit");
  await expect(again.getByRole("switch", { name: "Comments and reviews" })).toHaveAttribute("aria-checked", "false");
  await expect(again.getByTestId("link-password-value")).toHaveText("On");
  await expect(again.getByTestId("link-closes-value")).toContainText("End of");
  await expect(again.getByRole("button", { name: "Revoke link…" })).toBeVisible();

  // The client is asked for the password, then reads the message. (The track has no mix, so no composer to check
  // comments off on: the dialog showed it saved off above.)
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await expect(client.getByText("They added a password.")).toBeVisible();
  await client.getByLabel("Password").fill("paper-lanterns-draft");
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByRole("region", { name: "Message from the studio" })).toContainText("Draft note for the first visit");

  // Back on the link: welcome back, and Open goes straight in (#619, ADR 0028 point 11).
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: `Welcome back to ${title}` })).toBeVisible();
  await expect(client.getByText(/open until/i)).toBeVisible();
  await client.getByRole("link", { name: "Open" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await ctx.close();
});
