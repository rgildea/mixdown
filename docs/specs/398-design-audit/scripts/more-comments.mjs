// Design audit #398: four more client comments on Low Tide v3, after audit-seed.spec.ts (see mock.mjs's header).
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";
const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, storageState: "/tmp/claude-0/audit/client-state.json" });
const p = await ctx.newPage();
await p.goto("http://localhost:3000/review/" + P.album.split("/").pop(), { waitUntil: "networkidle" });
for (const [f, t] of [[0.09, "Much better, the vocal comes in right where it should now."], [0.38, "Can we hear a version with the backing vocals a little lower here?"], [0.64, "Snare is sitting better, thank you."], [0.88, "Ending reverb tail gets cut a bit early on my headphones."]]) {
  const box = await p.getByRole("slider").first().boundingBox();
  await p.mouse.click(box.x + box.width * f, box.y + box.height / 2);
  await p.getByLabel("Comment", { exact: true }).focus();
  await p.getByLabel("Comment", { exact: true }).fill(t);
  await p.getByRole("button", { name: "Post comment" }).click();
  await p.getByRole("region", { name: "Comments" }).getByText(t.slice(0, 20)).waitFor();
}
await b.close(); console.log("done");
