import { expect, test, type Page } from "@playwright/test";
import { CLIENT_MIX, clientPage, engineerShares, wav } from "./share";
import { adminAddTrack, adminAddVersion, adminSql, sessionUserId } from "./tamper";
import { DEV } from "./users";

const OUT = "/mnt/project-files/603-client-files-once/";
void CLIENT_MIX;
void wav;

// Each option drawn on the real client page by changing its markup (mockups only; nothing here ships).
const OPTIONS: Record<string, string> = {
  today: "",
  // A: the card becomes a banner (heading, summary, Download all); each track row downloads its own file.
  A: `(() => {
    const card = document.querySelector('[data-testid=delivery-files]');
    const btn = card.querySelector('ol button').cloneNode(true);
    card.querySelector('ol').remove();
    card.querySelectorAll(':scope > p').forEach(p => p.remove());
    card.querySelectorAll('p').forEach(p => { if (p.textContent.includes('one at a time below')) p.textContent = 'One zip, saved straight to your computer. Or take each track from its row below.'; });
    const table = document.querySelector('table[aria-label=Tracks]');
    const th = document.createElement('th'); th.className = 'w-16 px-4 py-2 font-normal'; th.textContent = 'FILE';
    table.querySelector('thead tr').appendChild(th);
    table.querySelectorAll('tbody tr[aria-label]').forEach(tr => {
      if (tr.getAttribute('aria-label').startsWith('Why')) return;
      const td = document.createElement('td'); td.className = 'px-4 py-2.5 align-top sm:align-middle';
      td.appendChild(btn.cloneNode(true)); tr.appendChild(td);
    });
    const note = document.createElement('p'); note.className = 'mt-2 text-xs text-subtle';
    note.innerHTML = 'Download each track from its row, or all of them at once above. Checksums are on the <u>approval record</u>.';
    table.parentElement.after(note);
  })()`,
  // B: the Files card is the list: the track list goes, each file row plays (the open one marked) and downloads.
  B: `(() => {
    const card = document.querySelector('[data-testid=delivery-files]');
    const table = document.querySelector('table[aria-label=Tracks]');
    const rows = [...table.querySelectorAll('tbody tr[aria-label]')].filter(r => !r.getAttribute('aria-label').startsWith('Why'));
    const lis = card.querySelectorAll('ol > li');
    lis.forEach((li, i) => {
      const r = rows[i]; if (!r) return;
      const status = r.querySelector('td:nth-child(2) span.text-xs, td:nth-child(2) .text-success');
      const len = r.querySelector('td:nth-child(3)').textContent;
      const name = li.querySelector('span.flex-col');
      if (status) { const s = document.createElement('span'); s.className = 'text-xs text-success'; s.textContent = status.textContent.replace('Withdraw mine',''); name.appendChild(s); }
      const size = li.querySelector(':scope > span.shrink-0.font-mono.text-xs'); size.textContent = len + ' · ' + size.textContent;
      if (r.getAttribute('aria-current') === 'true') { li.classList.add('bg-accent-surface'); li.style.boxShadow = 'inset 3px 0 0 var(--primary)'; li.querySelector('span.w-6').innerHTML = '<span style=\"color:var(--primary)\">▶</span>'; }
      else { name.querySelector('span').style.textDecoration = 'underline'; name.querySelector('span').style.textDecorationColor = 'var(--line-strong)'; name.querySelector('span').style.textUnderlineOffset = '4px'; }
    });
    const heading = [...document.querySelectorAll('h2,p,div')].find(e => /^01\\s/.test(e.textContent?.trim() ?? '') && e.children.length < 4);
    table.closest('div.overflow-hidden, section, div')?.remove();
    // The player stays for the open track.
  })()`,
  // C: keep both lists; the card shrinks to its heading line, with the files behind a disclosure.
  C: `(() => {
    const card = document.querySelector('[data-testid=delivery-files]');
    const ol = card.querySelector('ol');
    const n = ol.children.length;
    ol.remove();
    card.querySelectorAll(':scope > p').forEach(p => p.remove());
    const d = document.createElement('div'); d.className = 'flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-sm text-muted';
    d.innerHTML = 'Each file (' + n + ') <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 4l4 4-4 4"/></svg>';
    card.appendChild(d);
  })()`,
};

test("shots", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { sharePath, projectUrl, projectId } = await engineerShares(page, "Low Tide");
  adminSql(`update public.projects set title = 'Paper Lanterns', artist = 'The Hollow Pines' where id = '${projectId}';
    update public.project_studio_notes set client_name = 'J.M.' where project_id = '${projectId}';`);
  for (const t of ["Paper Lanterns", "Glasshouse"]) {
    const id = await adminAddTrack(DEV, projectId, t);
    await adminAddVersion(DEV, id, 1);
  }
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const user = (await sessionUserId(client.context()))!;
  const tracks = adminSql(`select string_agg(t.id || ':' || t.current_version_id, ',' order by t.position) from public.tracks t where t.project_id = '${projectId}'`).split(",");
  for (const [i, tv] of tracks.entries()) {
    const [t, v] = tv.split(":");
    adminSql(`
      with s as (insert into public.review_submissions (project_id, actor_id, display_name)
                 values ('${projectId}', '${user}', 'J.M.') returning id)
      insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
      select s.id, '${t}', '${v}', '${i < 3 ? "approve" : "request_changes"}', '${user}', 'J.M.' from s;`);
  }
  adminSql(`update public.versions set duration_ms = 214000 + (random()*60000)::int where track_id in (select id from public.tracks where project_id = '${projectId}')`);
  await page.goto(`${projectUrl}/delivery`);
  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();

  for (const theme of ["dark", "light"]) {
    await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: new URL(client.url()).origin }]);
    for (const [dev, w] of [["desktop", 1280], ["phone", 390]] as const) {
      if (dev === "phone" && theme === "light") continue;
      for (const [name, js] of Object.entries(OPTIONS)) {
        const p = await ctx.newPage();
        await p.setViewportSize({ width: w, height: 900 });
        await p.goto(client.url());
        await expect(p.getByTestId("delivery-files")).toBeVisible();
        await p.waitForTimeout(800);
        await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
        if (js) await p.evaluate(js);
        await p.screenshot({ path: `${OUT}603-${name}-${dev}-${theme}.png`, fullPage: true });
        await p.close();
      }
    }
  }
  await ctx.close();
});
