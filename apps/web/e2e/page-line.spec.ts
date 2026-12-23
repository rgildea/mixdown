import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";

// The line at the top of the window while the next page loads (#813): only for a page that takes over 200 ms, and until
// that page paints.

const line = (page: Page) => page.getByRole("progressbar", { name: "Loading the page" });
const link = (page: Page, name: string) => page.getByRole("banner").getByRole("link", { name });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

/** Holds the app's own loads of `path` back by `ms`. */
const slowPage = (page: Page, path: string, ms: number) =>
  page.route(
    (u) => u.pathname === path,
    async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      await route.continue();
    },
  );

/**
 * Clicks the header's link and watches every frame until the h1 says `to`: when the line first showed and when the page
 * painted (ms after the click), and how many frames after the line's first had neither. It clicks inside a frame and
 * counts from that frame's time: the browser starts an animation's clock at a frame's time, not at the moment the line is
 * added, so counting from a click between two frames can see the 200 ms wait end up to a frame early (#899).
 */
async function clickAndWatch(page: Page, name: string, to: string) {
  await expect(link(page, name)).toBeVisible();
  return page.evaluate(
    ({ name, to }) =>
      new Promise<{ shownAt: number | null; paintedAt: number; gaps: number }>((done) => {
        let start: number;
        let shownAt: number | null = null;
        let gaps = 0;
        const tick = () => {
          const at = performance.now() - start;
          const el = document.querySelector("[role=progressbar][aria-label='Loading the page']");
          const shown = el?.checkVisibility({ visibilityProperty: true }) ?? false;
          if (document.querySelector("h1")?.textContent === to) return done({ shownAt, paintedAt: at, gaps });
          if (shown) shownAt ??= at;
          else if (shownAt !== null) gaps++;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame((frame) => {
          start = frame;
          [...document.querySelectorAll<HTMLElement>("header a")].find((a) => a.textContent === name)!.click();
          requestAnimationFrame(tick);
        });
      }),
    { name, to },
  );
}

test("a page that takes over 200 ms shows the line until it paints", async ({ page }) => {
  // Temporary (#914): a changed line, to time the repeats.
  await signIn(page, DEV);
  await page.goto("/projects");
  await expect(heading(page, "Projects")).toBeVisible();
  await slowPage(page, "/profile", 1_000);
  const seen = await clickAndWatch(page, "Profile", "Profile");
  expect(seen.shownAt).toBeGreaterThanOrEqual(200);
  expect(seen.paintedAt).toBeGreaterThanOrEqual(1_000);
  expect(seen.gaps).toBe(0);
  await expect(line(page)).toHaveCount(0);

  // A click that leads to the page you're on ends too: nothing keeps sweeping.
  await link(page, "Profile").click();
  await expect(line(page)).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await expect(heading(page, "Profile")).toBeVisible();
});

test("a fast page shows no line", async ({ page }) => {
  // Temporary (#914): a changed line, to time the repeats.
  await signIn(page, DEV);
  await page.goto("/projects");
  // The server's own answer the first time, then the same one at once.
  const answers = new Map<string, { status: number; headers: Record<string, string>; body: Buffer }>();
  await page.route(
    (u) => u.pathname === "/profile",
    async (route) => {
      const url = route.request().url();
      if (!answers.has(url)) {
        const r = await route.fetch();
        answers.set(url, { status: r.status(), headers: r.headers(), body: await r.body() });
      }
      await route.fulfill(answers.get(url));
    },
  );
  // A busy runner can still take over 200 ms to paint: only a click that was fast counts.
  await expect(async () => {
    await page.goto("/projects");
    const seen = await clickAndWatch(page, "Profile", "Profile");
    expect(seen.paintedAt).toBeLessThan(200);
    expect(seen.shownAt).toBeNull();
  }).toPass({ timeout: 20_000 });
});

test("with reduced motion the line fades in place instead of sweeping", async ({ page }) => {
  // Temporary (#914): a changed line, to time the repeats.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, DEV);
  await page.goto("/projects");
  await slowPage(page, "/profile", 2_000);
  await link(page, "Profile").click();
  await expect(line(page)).toBeVisible();
  const look = await line(page).evaluate((e) => {
    const fill = e.firstElementChild!;
    return { animation: getComputedStyle(fill).animationName, full: fill.clientWidth === e.clientWidth };
  });
  expect(look).toEqual({ animation: "busy-fade", full: true });
});
