import { expect, test, type Page } from "@playwright/test";
import { requestMagicLink } from "./mailpit";
import { PROJECT_URL } from "./projects";
import { adminInviteAndCreate, adminSql, decodeSession, localAdmin, userRpc } from "./tamper";
import { TERMS_VERSION } from "../src/lib/terms";

// The beta Terms at first sign-in (#734, ADR 0032, mockup B of #537). Each test makes its own new engineer: the
// worker users accepted the Terms when they were seeded (scripts/dev-seed-users.mjs).

const unique = (tag: string) => `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;

async function newEngineer(page: Page, tag: string) {
  const email = unique(tag);
  await adminInviteAndCreate(email);
  return email;
}

const agree = (page: Page) => page.getByRole("button", { name: "Agree and continue" });
const accepted = (email: string) =>
  adminSql(
    `select string_agg(t.version, ',' order by t.accepted_at) from public.terms_acceptances t join auth.users u on u.id = t.user_id where u.email = '${email}';`,
  );

test.describe.configure({ mode: "parallel" });

test("a new engineer can't reach their projects until they agree; agreeing saves their names and opens New project", { tag: "@webkit" }, async ({ page }) => {
  const email = await newEngineer(page, "welcome");
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/welcome");
  await expect(page.getByRole("heading", { name: "Welcome to Mixdown" })).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  await expect(page.getByRole("link", { name: "Read the terms and privacy notice" })).toHaveAttribute("href", "/terms");

  // The lock: every studio page sends them back here.
  for (const path of ["/projects", "/projects/archived", "/profile"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/welcome");
  }
  expect(accepted(email)).toBe("");

  await page.getByLabel("Your name").fill("  J.N.  ");
  await page.getByLabel("Studio name").fill("Northside Studio");
  await agree(page).click();
  // Their first step is starting a project (#833): the dialog is open, ready to use, and `?new` is gone from the URL.
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL("/projects");
  await expect(dialog.getByRole("button", { name: "Choose files" })).toBeFocused(); // as from the button (#889)
  expect(accepted(email)).toBe(TERMS_VERSION);

  // Closed, it's the Projects page as ever, and a reload doesn't open it again.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/No projects yet/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/No projects yet/)).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.goto("/profile");
  await expect(page.getByLabel("Display name")).toHaveValue("J.N.");
  await expect(page.getByLabel("Studio name")).toHaveValue("Northside Studio");
  // Done: the step isn't shown again, and later visits don't open the dialog.
  await page.goto("/welcome");
  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(/No projects yet/)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("both names are optional", async ({ page }) => {
  const email = await newEngineer(page, "welcome-empty");
  await page.goto(await requestMagicLink(page, email));
  await agree(page).click();
  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  await expect(page).toHaveURL("/projects");
  expect(accepted(email)).toBe(TERMS_VERSION);

  // From there to a first project; Back from it shows Projects with the project in it (#888), not the dialog again.
  await page.getByRole("dialog").getByLabel("Title", { exact: true }).fill("First Light");
  await page.getByRole("dialog").getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(PROJECT_URL);
  await page.goBack();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByRole("table", { name: "Projects" }).getByRole("link", { name: "First Light" })).toBeVisible();
  await expect(page.getByText(/No projects yet/)).toBeHidden();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("after a Terms bump an engineer is asked again, for the Terms only", async ({ page }) => {
  const email = await newEngineer(page, "welcome-bump");
  // As if they accepted the version before this one, and then the Terms changed.
  adminSql(
    `insert into public.terms_acceptances (user_id, version, accepted_at) select id, 'beta-0', now() - interval '1 day' from auth.users where email = '${email}';`,
  );
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/welcome");
  await expect(page.getByRole("heading", { name: "The beta terms changed" })).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await expect(page.getByText("Not now?")).toBeVisible();
  await agree(page).click();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(/No projects yet/)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden(); // not a first sign-in: New project stays closed (#833)
  expect(accepted(email)).toBe(`beta-0,${TERMS_VERSION}`);
});

test("a page left open across a bump can't accept the new version for the old text", async ({ page }) => {
  const email = await newEngineer(page, "welcome-stale");
  await page.goto(await requestMagicLink(page, email));
  // The version the page showed is no longer the current one.
  await page.locator('input[name="version"]').evaluate((el) => ((el as HTMLInputElement).value = "beta-0"));
  await agree(page).click();
  await expect(page).toHaveURL("/welcome?changed=1");
  await expect(page.getByText("The beta terms changed while this page was open")).toBeVisible();
  expect(accepted(email)).toBe("");
});

test("the raw API: an engineer can't write an acceptance directly, for someone else, or for another version", async ({ page }) => {
  const email = await newEngineer(page, "welcome-api");
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/welcome");

  expect((await userRpc(page, "accept_terms", { p_version: "beta-99" })).body).toMatchObject({ code: "MX409" });
  const { url, anon } = localAdmin();
  const token = decodeSession(await page.context().cookies())?.access_token;
  const other = adminSql(`select id from auth.users where email = 'dev-w0@example.test';`);
  for (const row of [
    { version: TERMS_VERSION, accepted_at: "2026-01-01T00:00:00Z" },
    { user_id: other, version: TERMS_VERSION },
  ]) {
    const res = await fetch(`${url}/rest/v1/terms_acceptances`, {
      method: "POST",
      headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(row),
    });
    expect(res.status).toBe(403);
  }
  expect(accepted(email)).toBe("");
});
