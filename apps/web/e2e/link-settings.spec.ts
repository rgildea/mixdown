import { expect, test, type Page } from "@playwright/test";
import { clientPage, createProjectLink, engineerShares, openShare, revokeProjectLink } from "./share";
import { trackIdOf } from "./projects";
import { captureAction, commentActionCalls, recordActions, replayAction } from "./tamper";

// The review link's settings (#230, mockup A): a message to the client and a Comments and reviews switch in the share
// card. The message shows under the project title on the review page; the switch off (#639) turns the client's composer
// into a line, leaves earlier comments read only and takes the review card away. The server refuses a client's comment
// and review (tamper tests).

/** The Share dialog (#463), opened if it isn't already. */
const shareCard = (page: Page) => openShare(page);
const comments = (page: Page) => page.getByRole("region", { name: "Comments" }).getByRole("listitem");

async function openAsClient(page: Page, sharePath: string) {
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen" }).click();
  await expect(page).toHaveURL(/\/review\//);
}

async function saveMessage(page: Page, text: string) {
  const card = await shareCard(page);
  await card.getByLabel("Message to your client").fill(text);
  // Done doesn't save it, so the dialog says so until it's saved (#463).
  await expect(card.getByText("Not saved", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Save message" }).click();
  await expect(card.getByRole("status")).toHaveText(text.trim() ? "Saved" : "Message removed");
  await expect(card.getByText("Not saved", { exact: true })).toHaveCount(0);
}

test("the studio's message shows to the client under the title, belongs to its link, and can be removed", async ({
  page,
  browser,
}) => {
  const title = `Message ${Date.now()}`;
  const { projectUrl, sharePath } = await engineerShares(page, title);
  const card = await shareCard(page);
  await expect(card.getByTestId("message-count")).toHaveText("0 / 500");
  await saveMessage(page, "  J., one review for the band please.\nHeadphones first.  ");
  await page.reload();
  await shareCard(page);
  await expect(card.getByLabel("Message to your client")).toHaveValue("J., one review for the band please.\nHeadphones first.");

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
  await expect((await shareCard(page)).getByLabel("Message to your client")).toHaveValue("");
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
  const review = client.getByRole("region", { name: "Your review" });
  await review.getByRole("button", { name: "Approve", exact: true }).click();
  await review.getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Submit your review?" });
  const submitCall = await captureAction(client, () => dialog.getByRole("button", { name: "Submit review" }).click());
  // Sent for real by replaying it while the switch is on, so the track has a status to keep showing once it's off.
  const reviewArgs = [
    new URL(client.url()).pathname.split("/")[2],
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
  await expect(client.getByRole("region", { name: "Your review" })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  // A single has no sheet, so its status stays in view, read only: the approval, with no Withdraw.
  await expect(client.getByLabel("Status", { exact: true })).toContainText("Approved");
  await expect(client.getByRole("button", { name: "Withdraw mine" })).toHaveCount(0);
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
  await expect(client.getByRole("button", { name: "Withdraw mine" })).toBeVisible();
  await ctx.close();
});
