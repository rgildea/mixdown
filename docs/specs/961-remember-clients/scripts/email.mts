// #961: the code email, in the style of supabase/templates/magic_link.html. Run: node email.mts
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
const require = createRequire(new URL("../../../../apps/web/x.js", import.meta.url));
const { chromium } = require("@playwright/test");
const src = readFileSync(new URL("../../../../supabase/templates/magic_link.html", import.meta.url), "utf8").replace(/<!--[\s\S]*?-->\n?/, "");
const cardAt = src.indexOf('<td class="card"');
const start = src.indexOf(">", cardAt) + 1, end = src.indexOf("</td></tr>", start);
const body = `
<div class="fg" style="font-size:18px;line-height:26px;font-weight:600;color:#1a1815">Your Mixdown code</div>
<div class="muted" style="font-size:15px;line-height:22px;color:#4f4a43;margin-top:6px">Type it on the page where you asked for it.</div>
<div class="fg" style="font-family:ui-monospace,Menlo,monospace;font-size:30px;line-height:40px;font-weight:600;letter-spacing:4px;color:#1a1815;margin-top:14px">{{ .Token }}</div>
<div class="subtle" style="font-size:12px;line-height:16px;color:#655f56;margin-top:10px">It works once, for an hour. Mixdown never asks for it by phone or message, so don't pass it on.</div>
`;
const footStart = src.indexOf(">", src.indexOf('<td class="subtle"', end)) + 1, footEnd = src.indexOf("</td>", footStart);
const html = (src.slice(0, start) + body + src.slice(end, footStart) + "Didn't ask for this? Ignore it: nobody can use your address without this code." + src.slice(footEnd))
  .replace(/<title>.*?<\/title>/, "<title>Your Mixdown code</title>");
writeFileSync(new URL("../code-email.html", import.meta.url), html);
const b = await chromium.launch();
for (const theme of ["dark", "light"]) for (const [size, w] of [["desktop", 720], ["phone", 390]] as const) {
  const p = await b.newPage({ viewport: { width: w, height: 330 }, deviceScaleFactor: 2, colorScheme: theme });
  await p.setContent(html.replace("{{ .Token }}", "48271093"));
  await p.screenshot({ path: `/tmp/wt/out/email-${size}-${theme}.png` });
}
await b.close();
