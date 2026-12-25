import { expect, test, type Page } from "@playwright/test";
import { adminAddVersion } from "./tamper";
import { DEV } from "./users";
import { postAs, reviewAs, sharedAlbum } from "./returning-client";

// A returning client is told which track has a new mix, and what the studio answered (#927, client A in
// docs/specs/957-returning-client). The phone's side is in returning-client.phone.spec.ts.
test.describe.configure({ mode: "parallel" });

const comments = (page: Page) => page.getByRole("region", { name: "Comments", exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Your review", exact: true });
const cell = (page: Page, title: string) =>
  page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: title, exact: true }).getByTestId("sheet-status");

test("after a review: the landing names the track, Open goes to it, the reply is there, and the bar says what's left", async ({ page, browser }) => {
  test.slow(); // two browsers and five uploads' worth of setup
  const { projectId, tracks, titles, project, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const [a, b, c] = tracks;
  const ask = await postAs(client, "J.M.", b, "The snare pokes out");
  await reviewAs(client, projectId, { [a]: "approve", [b]: "request_changes", [c]: "approve" });

  // Nothing new yet: a reply alone changes neither page.
  await postAs(page, "R.G.", b, "Down 1.5 dB on v2", ask);
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: `Welcome back to ${project}` })).toBeVisible();
  await client.getByRole("link", { name: "Open", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}$`));
  await expect(bar(client)).toContainText("Review sent");

  await adminAddVersion(DEV, b, 2);
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: `${titles[1]} has a new mix` })).toBeVisible();
  await expect(client.getByRole("main")).toContainText("also replied to your comment.");
  await client.getByRole("link", { name: "Open", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}\\?track=${b}$`));

  await expect(cell(client, titles[1])).toHaveText("New mix");
  await expect(cell(client, titles[0])).toContainText("Approved");
  await expect(client.getByTestId("verdict")).toContainText("New mix");
  await expect(client.getByTestId("verdict-line")).toHaveText("You asked for changes on v1. R.G. replied");
  // The thread sits in This version, without a switch; the counts stay v2's.
  await expect(comments(client).getByRole("button", { name: "This version 0" })).toHaveAttribute("aria-pressed", "true");
  await expect(comments(client).getByRole("heading", { level: 3 })).toHaveText("v1 · Answered since your review");
  await expect(comments(client).getByTestId("answered")).toContainText("Down 1.5 dB on v2");
  await expect(comments(client)).toContainText("No comments on v2 yet.");
  await expect(bar(client)).toContainText("1 new mix to review");
  await expect(bar(client).getByTestId("review-waiting")).toHaveText(`${titles[1]} · you approved the other 2`);
  await expect(bar(client).getByRole("button", { name: "Submit review" })).toBeVisible();

  // On another track the bar leads to the one that waits; a bookmark of the project opens on it.
  await client.goto(`/review/${projectId}?track=${a}`);
  await expect(client.getByTestId("my-verdict")).toContainText("Approved");
  await bar(client).getByRole("link", { name: `Go to ${titles[1]}` }).click();
  await expect(client).toHaveURL(new RegExp(`track=${b}$`));
  await client.goto(`/review/${projectId}`);
  await expect(client).toHaveURL(new RegExp(`track=${b}$`));

  // Approving it is the end of it: both pages read as before.
  await client.getByTestId("verdict").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(bar(client).getByTestId("review-counts")).toContainText("1 approve");
  await bar(client).getByRole("button", { name: "Submit review" }).click();
  const send = client.getByRole("dialog", { name: "Send your review?" });
  await send.getByLabel("Your name").fill("J.M."); // the seeded comment and review didn't save it in this browser
  await send.getByRole("button", { name: "Send review" }).click();
  await expect(bar(client)).toContainText("Review sent");
  await expect(client).toHaveURL(new RegExp(`track=${b}$`));
  await expect(cell(client, titles[1])).toContainText("Approved");
  await expect(comments(client).getByTestId("answered")).toHaveCount(0);
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: `Welcome back to ${project}` })).toBeVisible();
  await ctx.close();
});

test("only commented, never reviewed: told about both new mixes; resolving the answered comment clears it", async ({ page, browser }) => {
  test.slow();
  const { projectId, tracks, titles, sharePath, ctx, client } = await sharedAlbum(page, browser);
  const [a, b, c] = tracks;
  const ask = await postAs(client, "J.M.", b, "Bass up in the verse?");
  await postAs(client, "J.M.", c, "Ending cuts off early");
  await postAs(page, "R.G.", b, "Up 1 dB on v2", ask);
  for (const t of [a, b, c]) await adminAddVersion(DEV, t, 2);

  await client.goto(sharePath);
  // Not the first track: they only listened to that one.
  await expect(client.getByRole("heading", { name: `${titles[1]} and ${titles[2]} have new mixes` })).toBeVisible();
  await client.getByRole("link", { name: "Open", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}\\?track=${b}$`));
  await expect(client.getByTestId("verdict-line")).toHaveText("You commented on v1. R.G. replied");
  await expect(cell(client, titles[0])).toHaveText("Not reviewed");
  await expect(cell(client, titles[2])).toHaveText("New mix");
  // They haven't sent a review, so the bar is still the unsent one's.
  await expect(bar(client).getByTestId("review-counts")).toContainText("3 to go");

  await expect(comments(client).getByRole("heading", { level: 3 })).toHaveText("v1 · Answered");
  await comments(client).getByTestId("answered").getByRole("button", { name: "Resolve" }).click();
  await expect(comments(client).getByTestId("answered")).toHaveCount(0);
  // Its row is gone, so focus goes to the card's heading, not the top of the page (#687).
  await expect(comments(client).getByRole("heading", { name: "Comments" })).toBeFocused();
  await expect(client.getByTestId("verdict-line")).toHaveText("You commented on v1.");
  await ctx.close();
});
