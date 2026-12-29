import { expect, test, type Page, type Route } from "@playwright/test";
import { signIn } from "./mailpit";
import { projectMenu } from "./projects";
import { adminCreateTrack } from "./tamper";
import { DEV } from "./users";

// The shared Dialog (#900): browsers close a <dialog> on a repeated Esc even when its cancel is prevented, so one that is
// saving opens again and its error is seen. Edit details stands in for every dialog with `busy`.

/** Edit details, saving `title`, its Server Action held while Esc is pressed five times, then answered by `answer`. */
async function saveThenEscape(page: Page, title: string, answer: (action: Route) => Promise<void>) {
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await dialog.getByLabel("Title").fill(title);
  const held = new Promise<Route>((resolve) =>
    page.route("**/*", (route) => (route.request().headers()["next-action"] ? resolve(route) : route.fallback())),
  );
  await dialog.getByRole("button", { name: "Save" }).click();
  const route = await held;
  await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await answer(route);
  await page.unroute("**/*");
}

test("Esc pressed again and again doesn't close a dialog that is saving", { tag: "@webkit" }, async ({ page }) => {
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  const title = `Slow save ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title);
  await page.goto(`/projects/${track.project_id}`);
  await projectMenu(page, "Edit details…");

  // The save fails: its error shows.
  await saveThenEscape(page, `${title} b`, (action) => action.abort());
  await expect(dialog.getByText("Couldn't reach the server. Try again.")).toBeVisible();

  // The save works: the dialog closes, and stays closed.
  await saveThenEscape(page, `${title} c`, (action) => action.continue());
  await expect(page.getByRole("heading", { level: 1, name: `${title} c` })).toBeVisible();
  await expect(dialog).toBeHidden();

  // Nothing saving: one Esc closes it.
  await projectMenu(page, "Edit details…");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Esc while a dialog is saving doesn't cancel the save, as it would in Safari", { tag: "@webkit" }, async ({ page }) => {
  // Safari itself takes an Esc no page code prevented as "stop loading" (#924). Playwright's browsers don't, so do it here.
  await page.addInitScript(() =>
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) window.stop();
    }),
  );
  const title = `Stopped save ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title);
  await page.goto(`/projects/${track.project_id}`);
  await projectMenu(page, "Edit details…");

  await saveThenEscape(page, `${title} b`, (action) => action.continue());
  await expect(page.getByRole("heading", { level: 1, name: `${title} b` })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Edit details" })).toBeHidden();
});

test("Esc closes a dialog from the moment its save has ended", { tag: "@webkit" }, async ({ page }) => {
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  const title = `Ended save ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title);
  await page.goto(`/projects/${track.project_id}`);
  await projectMenu(page, "Edit details…");

  // Pressed from the page, in the very update that ends "Saving…": pressed from here it would come some ms later (#971).
  await dialog.evaluate((el) => {
    let saving = false;
    new MutationObserver((_, observer) => {
      const was = saving;
      saving = !!el.textContent?.includes("Saving…");
      if (!was || saving) return;
      observer.disconnect();
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      el.dispatchEvent(esc);
      el.dataset.escRefused = String(esc.defaultPrevented);
    }).observe(el, { subtree: true, childList: true, characterData: true });
  });
  await saveThenEscape(page, `${title} b`, (action) => action.abort());
  await expect(dialog).toHaveAttribute("data-esc-refused", "false");
});
