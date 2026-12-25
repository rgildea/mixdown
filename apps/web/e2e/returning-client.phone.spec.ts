import { devices, expect, test } from "@playwright/test";
import { adminAddVersion } from "./tamper";
import { DEV } from "./users";
import { postAs, reviewAs, sharedAlbum } from "./returning-client";

// A returning client on a phone (#927): the reply is below the track list, so links beside the track's name and in the
// verdict row lead to it. The rest is in returning-client.spec.ts.

test("a new mix on a phone: named on the landing, opened first, with a link down to the studio's reply", async ({ page, browser }) => {
  test.slow();
  const { projectId, tracks, titles, sharePath, ctx, client } = await sharedAlbum(page, browser, devices["iPhone 13"]);
  const [a, b, c] = tracks;
  const ask = await postAs(client, "J.M.", b, "The snare pokes out");
  await reviewAs(client, projectId, { [a]: "approve", [b]: "request_changes", [c]: "approve" });
  await postAs(page, "R.G.", b, "Down 1.5 dB on v2", ask);
  await adminAddVersion(DEV, b, 2);

  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: `${titles[1]} has a new mix` })).toBeVisible();
  await client.getByRole("link", { name: "Open", exact: true }).click();
  await expect(client).toHaveURL(new RegExp(`track=${b}$`));
  await expect(client.getByRole("row", { name: titles[1], exact: true }).getByText("New mix").filter({ visible: true })).toHaveCount(1);
  await expect(client.getByTestId("verdict-line").getByRole("link", { name: "R.G. replied" })).toBeVisible();
  await expect(client.getByText("Down 1.5 dB on v2")).not.toBeInViewport();
  await client.getByTestId("comments-link").getByRole("link", { name: "1 reply" }).click();
  await expect(client.getByText("Down 1.5 dB on v2")).toBeInViewport();
  await expect(client.getByRole("region", { name: "Your review", exact: true })).toContainText("1 new mix to review");

  // Another track open: the way there fits beside the names, and the page doesn't scroll sideways.
  await client.goto(`/review/${projectId}?track=${a}`);
  await expect(client.getByRole("link", { name: `Go to ${titles[1]}` })).toBeInViewport();
  expect(await client.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await ctx.close();
});
