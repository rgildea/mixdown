import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares } from "./share";
import { decodeSession, publicAuth, userRpc } from "./tamper";

// Comment replies (#266, ADR 0013 "Replies", design in docs/specs/537-invite-flow section 4).
test.describe.configure({ mode: "parallel" });

/** A client on the share link, past Listen, on the review page. */
async function clientOn(browser: Parameters<typeof clientPage>[0], sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, page };
}

async function postComment(page: Page, text: string, name?: string) {
  await page.getByLabel("Comment", { exact: true }).focus();
  if (name) await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" })).toContainText(text);
}

/** The top-level comment in the list whose text is `text`. */
const thread = (page: Page, text: string) =>
  page.getByRole("region", { name: "Comments" }).locator("li:not([data-reply])").filter({ hasText: text }).first();

async function reply(page: Page, parentText: string, text: string) {
  const t = thread(page, parentText);
  await t.getByRole("button", { name: "Reply", exact: true }).click();
  const box = t.getByRole("form", { name: /^Reply to / });
  await expect(box).toContainText("no timestamp");
  // Someone who hasn't given a name yet (an engineer with no profile, a new client) gives it here, once.
  if (await box.getByLabel("Your name").count()) await box.getByLabel("Your name").fill("R.G.");
  await box.getByLabel("Reply text").fill(text);
  await box.getByRole("button", { name: "Send reply" }).click();
  await expect(t.locator("li[data-reply]").filter({ hasText: text })).toBeVisible();
}

test("a thread: the studio replies under the client's comment, the client is invited to resolve it, a deleted parent keeps its replies", async ({
  page,
  browser,
}) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Replies ${Date.now()}`);
  const { ctx, page: client } = await clientOn(browser, sharePath);
  await postComment(client, "Is the vocal too loud here?", "J.M.");

  // The studio answers under it: no new pin, no timestamp, the Studio tag.
  await page.goto(trackUrl);
  const pins = await page.getByTestId("comment-pin").count();
  await reply(page, "Is the vocal too loud here?", "Pulled it down 1 dB");
  const studioReply = thread(page, "Is the vocal too loud here?").locator("li[data-reply]");
  await expect(studioReply).toContainText("Studio");
  await expect(page.getByTestId("comment-pin")).toHaveCount(pins);
  // A reply has no Reply or Resolve of its own.
  await expect(studioReply.getByRole("button", { name: "Reply" })).toHaveCount(0);
  await expect(studioReply.getByRole("button", { name: "Resolve" })).toHaveCount(0);

  // The client sees it, is invited to resolve on the current version, and answers too.
  await client.reload();
  const theirs = thread(client, "Is the vocal too loud here?");
  await expect(theirs.locator("li[data-reply]")).toContainText("Pulled it down 1 dB");
  await expect(theirs.getByTestId("resolve-invite")).toBeVisible();
  await reply(client, "Is the vocal too loud here?", "Thanks, sounds right");
  await expect(theirs.locator("li[data-reply]").filter({ hasText: "Thanks" })).toContainText("Client");
  // The studio's reply is the studio's: the client gets no Delete on it.
  await expect(theirs.locator("li[data-reply]").filter({ hasText: "Pulled it down" }).getByRole("button", { name: "Delete" })).toHaveCount(0);
  await theirs.getByRole("button", { name: "Resolve", exact: true }).first().click();
  await expect(theirs).toHaveAttribute("data-resolved", "");

  // The studio can't delete the client's reply (Q1), but deletes the comment: the thread stays as "Comment deleted".
  await page.reload();
  const studioView = thread(page, "Is the vocal too loud here?");
  await expect(studioView.locator("li[data-reply]").filter({ hasText: "Thanks" }).getByRole("button", { name: "Delete" })).toHaveCount(0);
  await studioView.getByRole("button", { name: "Delete" }).first().click();
  // The confirm in the row (before the replies, so first).
  await studioView.getByRole("button", { name: "Delete", exact: true }).first().click();
  const kept = page.getByRole("region", { name: "Comments" }).locator("li:not([data-reply])").filter({ hasText: "Comment deleted" });
  await expect(kept).toBeVisible();
  await expect(kept.locator("li[data-reply]")).toHaveCount(2);
  await expect(kept).not.toContainText("Is the vocal too loud here?");
  await expect(kept.getByRole("button", { name: "Reply" })).toHaveCount(0);
  await ctx.close();
});

test("tamper: the database refuses a reply to a reply, a timed reply, resolving a reply and the studio deleting a client's reply (#266)", async ({
  page,
  browser,
}) => {
  const { sharePath } = await engineerShares(page, `Replies tamper ${Date.now()}`);
  const { ctx, page: client } = await clientOn(browser, sharePath);
  await postComment(client, "Top-level", "J.M.");
  await reply(client, "Top-level", "First reply");

  const token = decodeSession(await ctx.cookies())?.access_token;
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
  const rows = (await (await fetch(`${rest}/comments?select=id,track_id,version_id,parent_id,body`, { headers })).json()) as {
    id: string;
    track_id: string;
    version_id: string;
    parent_id: string | null;
    body: string;
  }[];
  const top = rows.find((r) => r.body === "Top-level")!;
  const first = rows.find((r) => r.body === "First reply")!;
  expect(first.parent_id).toBe(top.id);
  const post = (parent_id: string, at_ms: number | null) =>
    fetch(`${rest}/comments`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify({ track_id: top.track_id, version_id: top.version_id, parent_id, at_ms, body: "x", author_name: "J.M." }),
    }).then(async (r) => (r.status === 201 ? 201 : ((await r.json()) as { code: string }).code));

  expect(await post(first.id, null)).toBe("23514"); // a reply to a reply
  expect(await post(top.id, 1000)).toBe("23514"); // a reply with a time
  expect(await post(top.id, null)).toBe(201); // positive control
  const resolve = await fetch(`${rest}/rpc/resolve_comment`, { method: "POST", headers, body: JSON.stringify({ comment_id: first.id }) });
  expect(((await resolve.json()) as { code: string }).code).toBe("42501");
  // The studio can't delete a client's reply (Q1), nor can a client Resolve all.
  expect((await userRpc(page, "delete_comment", { comment_id: first.id })).status).toBe(403);
  const all = await fetch(`${rest}/rpc/resolve_version_comments`, { method: "POST", headers, body: JSON.stringify({ p_version_id: top.version_id }) });
  expect(((await all.json()) as { code: string }).code).toBe("42501");
  await ctx.close();
});

test("Resolve all: the studio resolves every open comment on the version after a yes", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Resolve all ${Date.now()}`);
  const { ctx, page: client } = await clientOn(browser, sharePath);
  await postComment(client, "Kick too loud", "J.M.");
  await postComment(client, "Snare too quiet");
  await ctx.close();

  await page.goto(trackUrl);
  const list = page.getByRole("region", { name: "Comments" });
  await list.getByRole("button", { name: "Resolve all 2" }).click();
  await expect(list).toContainText("Resolve all 2 open comments on v1?");
  await list.getByTestId("resolve-all").getByRole("button", { name: "Resolve all", exact: true }).click();
  await expect(list.locator("li[data-resolved]")).toHaveCount(2);
  await expect(list.getByTestId("resolve-all")).toHaveCount(0);
});
