import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { DEV, DEV2 } from "./users";

// The header of the pages a share link reaches (#83, mockup A): a signed-in engineer gets their usual header, and a
// studio member also gets a "Client preview" line back to the project; a client gets the Mixdown mark alone, with no
// sign out and no email.

async function expectEngineerHeader(page: Page, email: string) {
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("link", { name: "Mixdown" })).toHaveAttribute("href", "/projects");
  await expect(banner.getByRole("link", { name: "Profile" })).toBeVisible();
  await expect(banner).toContainText(email);
  // The whole address (#919): a subject, and nothing about the project the page shows.
  await expect(banner.getByRole("link", { name: "Send feedback" })).toHaveAttribute(
    "href",
    "mailto:feedback@mixdown.audio?subject=Mixdown%20feedback",
  );
  await expect(banner.getByRole("button", { name: "Sign out" })).toBeVisible();
}

async function expectClientHeader(page: Page) {
  const banner = page.getByRole("banner");
  await expect(banner).toHaveText("Mixdown");
  await expect(page.getByRole("link", { name: "Mixdown" })).toHaveCount(0); // Projects would only send a client to sign in
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Send feedback" })).toHaveCount(0);
  await expect(page.getByText("Client preview.")).toHaveCount(0);
}

test("every studio page's header has Send feedback, and it fits a 320 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { projectId } = await engineerShares(page, `Header feedback ${Date.now()}`);
  const project = `/projects/${projectId}`;
  for (const path of ["/projects", "/projects/archived", project, `${project}/delivery`, `${project}/record`, "/profile"]) {
    await page.goto(path);
    await expectEngineerHeader(page, DEV);
    // Whole labels, inside the page's 16 px gutter: they wrap onto a second line, never break or run past the edge.
    const nav = page.getByRole("navigation", { name: "Account" });
    const boxes = await nav.locator("> *").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
    expect(Math.max(...boxes), path).toBeLessThanOrEqual(320 - 16);
    expect((await nav.getByRole("link", { name: "Send feedback" }).boundingBox())!.height, path).toBeLessThan(30);
  }
});

test("a studio member previewing the link gets their own header and a way back to the project", async ({ page }) => {
  const title = `Header studio ${Date.now()}`;
  const { projectId, sharePath } = await engineerShares(page, title);
  await page.goto(sharePath);
  await expectEngineerHeader(page, DEV);
  await page.getByRole("button", { name: "Preview as client" }).click();
  await expect(page).toHaveURL(/\/review\//);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expectEngineerHeader(page, DEV);
  await expect(page.getByText("Client preview. This is the page your client sees.")).toBeVisible();

  // The approval record says the same, and Back to project goes to this project, not Projects (decided on #83).
  await page.goto(`/review/${projectId}/record`);
  await expectEngineerHeader(page, DEV);
  await page.getByRole("link", { name: "Back to project" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
});

test("a client sees only the mark: no sign out, no email, no preview line", async ({ page, browser }) => {
  const title = `Header client ${Date.now()}`;
  const { projectId, sharePath } = await engineerShares(page, title);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await expectClientHeader(client);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client.getByRole("heading", { name: title })).toBeVisible();
  await expectClientHeader(client);
  await expect(client.getByText(DEV)).toHaveCount(0);

  await client.goto(`/review/${projectId}/record`);
  await expect(client.getByRole("heading", { name: "Approval record" })).toBeVisible();
  await expectClientHeader(client);

  // A project the client has no grant for: the not-available page, same header.
  await client.goto(`/review/${randomUUID()}`);
  await expect(client.getByRole("heading", { name: "This page isn't available" })).toBeVisible();
  await expectClientHeader(client);
  await ctx.close();
});

test("another studio's engineer on the link gets their own header, without the preview line", async ({ page, browser }) => {
  const title = `Header other ${Date.now()}`;
  const { sharePath } = await engineerShares(page, title);
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signIn(otherPage, DEV2);
  await otherPage.goto(sharePath);
  await otherPage.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(otherPage.getByRole("heading", { name: title })).toBeVisible();
  await expectEngineerHeader(otherPage, DEV2);
  await expect(otherPage.getByText("Client preview.")).toHaveCount(0);
  await other.close();
});
