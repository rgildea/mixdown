import { test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql } from "./tamper";
import { DEV } from "./users";

// #702 mockups: the real pages on the local stack, each option drawn by changing its markup (nothing here ships).
// Copy into apps/web/e2e/, run it, delete it.
const OUT = "/mnt/project-files/702-one-page-width/";

// A: the header stays on the 1280 shell; the page is a 960 column that starts at the wordmark.
// B: these pages narrow the whole shell, header too, to 960, centred.
const OPTIONS: Record<string, string> = {
  today: "",
  A: `(() => {
    const main = document.querySelector('main');
    main.classList.remove('mx-auto'); main.classList.add('max-w-shell', 'w-full');
    main.querySelectorAll('.max-w-md').forEach(e => e.classList.remove('max-w-md'));
  })()`,
  B: `(() => {
    const shell = document.querySelector('div.max-w-wide');
    shell.classList.replace('max-w-wide', 'max-w-shell');
    const main = document.querySelector('main');
    main.querySelectorAll('.max-w-md').forEach(e => e.classList.remove('max-w-md'));
  })()`,
};

// Hide Next's dev badge and fill the Profile fields as a real studio would have them.
const FILL = `(() => {
  const st = document.createElement('style'); st.textContent = 'nextjs-portal{display:none!important}'; document.head.appendChild(st);
  const f = document.querySelectorAll('main input[type=text], main input:not([type])');
  document.querySelectorAll('main p').forEach(p => { if (p.textContent.startsWith("You haven't set a name")) p.remove(); });
  if (f[0]) f[0].value = 'R.G.'; if (f[1]) f[1].value = 'Harbour Room';
  document.querySelectorAll('header *').forEach(e => { if (e.children.length === 0 && /@example\\.test/.test(e.textContent)) e.textContent = 'rg@example.test'; });
})()`;

async function theme(page: Page, t: "dark" | "light") {
  await page.context().addCookies([{ name: "mixdown-theme", value: t, domain: "localhost", path: "/" }]);
}

test("shots", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, "Paper Lanterns");
  adminSql(`update public.projects set title = 'Paper Lanterns', artist = 'The Hollow Pines' where id = '${track.project_id}';`);
  const b = await adminAddTrack(DEV, track.project_id, "Glasshouse");
  const c = await adminAddTrack(DEV, track.project_id, "Harbour Lights");
  await adminAddVersion(DEV, track.id, 1);
  await adminAddVersion(DEV, b, 1);
  await adminAddVersion(DEV, c, 1);
  await adminAddVersion(DEV, track.id, 2);
  adminSql(`update public.versions set name = 'final mix' where track_id in ('${track.id}', '${b}', '${c}');`);
  const pages: Record<string, string> = {
    projects: "/projects",
    profile: "/profile",
    release: `/projects/${track.project_id}/delivery`,
  };
  for (const t of ["dark", "light"] as const) {
    await theme(page, t);
    for (const [name, path] of Object.entries(pages)) {
      for (const [opt, js] of Object.entries(OPTIONS)) {
        if (name === "projects" && opt !== "today") continue;
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await page.evaluate(FILL);
        if (js) await page.evaluate(js);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}702-${name}-${opt}-desktop-${t}.png`, fullPage: true });
      }
      if (name === "projects") continue;
      for (const opt of ["today", "A"]) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await page.evaluate(FILL);
        if (opt === "A") await page.evaluate(OPTIONS.A);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}702-${name}-${opt}-phone-${t}.png`, fullPage: true });
      }
    }
  }
  await ctx.close();
});
