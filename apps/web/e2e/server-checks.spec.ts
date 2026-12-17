// The server must enforce every upload rule even when the browser is bypassed (ADR 0003).
// Each test lets the real UI run, then tampers with one Server Action argument or the storage
// request, exactly as a malicious client could.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import {
  adminCountTracks,
  adminCreateTrack,
  isCreateUploadUrl,
  isFinishUpload,
  isResignUpload,
  replayAction,
  tamperAction,
  type ActionCall,
} from "./tamper";
import { DEV, DEV2 } from "./users";
import { openAddTrack, startTrack, TRACK_URL } from "./projects";
import { unscannableMp3 } from "./share";

const mp3 = { ...unscannableMp3(2000), name: "mix.mp3" };

async function submitNewTrack(page: Page, title = `Server check ${Date.now()}`) {
  await openAddTrack(page);
  await startTrack(page, title, mp3);
  return title;
}

test.beforeEach(async ({ page }) => {
  await signIn(page, DEV);
});

test("can't get an upload URL for another workspace's track", async ({ page }) => {
  const foreign = await adminCreateTrack(DEV2, `dev2 track ${Date.now()}`);
  await tamperAction(page, isCreateUploadUrl, (a) => ({ ...a, trackId: foreign.id }));
  await submitNewTrack(page);
  await expect(page.getByText("Track not found.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0); // not retryable
});

test("prototype-property extensions are rejected (x.constructor)", async ({ page }) => {
  await tamperAction(page, isCreateUploadUrl, (a) => ({ ...a, filename: "x.constructor" }));
  await submitNewTrack(page);
  await expect(page.getByText("Only WAV, AIFF, FLAC, MP3, AAC or M4A files can be uploaded.")).toBeVisible();
});

test("the size limit is enforced server-side", async ({ page }) => {
  await tamperAction(page, isCreateUploadUrl, (a) => ({ ...a, size: 600 * 1024 * 1024 }));
  await submitNewTrack(page);
  await expect(page.getByText("That file is 600 MB. The limit is 500 MB.")).toBeVisible();
});

test("non-integer sizes are rejected", async ({ page }) => {
  await tamperAction(page, isCreateUploadUrl, (a) => ({ ...a, size: "2000" }));
  await submitNewTrack(page);
  await expect(page.getByText("Invalid file.")).toBeVisible();
});

test("can't register an object key that wasn't issued for this track", async ({ page }) => {
  const foreign = await adminCreateTrack(DEV2, `dev2 track ${Date.now()}`);
  await tamperAction(page, isFinishUpload, (a) => ({
    ...a,
    key: `${foreign.workspace_id}/${foreign.id}/v1-00000000-0000-0000-0000-000000000000.mp3`,
  }));
  await submitNewTrack(page);
  await expect(page.getByText("Invalid upload.")).toBeVisible();
});

test("finishUpload checks the stored object's size", async ({ page }) => {
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, size: (a.size as number) + 1 }));
  await submitNewTrack(page);
  await expect(page.getByText("The uploaded file doesn't match. Choose the file again.")).toBeVisible();
});

test("storage rejects an upload whose content type differs from the signed one", async ({ page }) => {
  await page.route("http://127.0.0.1:55340/**", (route) =>
    route.request().method() === "PUT"
      ? route.continue({ headers: { ...route.request().headers(), "content-type": "text/html" } })
      : route.fallback(),
  );
  await submitNewTrack(page);
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible();
});

test("a lost finishUpload response can be retried (idempotent)", async ({ page }) => {
  // Let the first finishUpload reach the server, but lose its response.
  let loseOnce = true;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (loseOnce && req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes('"key"')) {
      loseOnce = false;
      await route.fetch(); // the server processes it…
      return route.abort("connectionreset"); // …but the browser never hears back
    }
    return route.fallback();
  });
  const title = await submitNewTrack(page);
  await expect(page.getByText("Couldn't reach the server.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 }); // saved, not just uploading
});

// #21: a PUT that fails on the network or with a 5xx retries by itself, twice, for the same key (ADR 0003 step 3).
const STORAGE = "http://127.0.0.1:55340/**";

test("a dropped upload retries by itself, for the same key, with If-None-Match", async ({ page }) => {
  const puts: { path: string; ifNoneMatch?: string }[] = [];
  await page.route(STORAGE, (route) => {
    const req = route.request();
    if (req.method() !== "PUT") return route.fallback();
    puts.push({ path: new URL(req.url()).pathname, ifNoneMatch: req.headers()["if-none-match"] });
    return puts.length === 1 ? route.abort("connectionreset") : route.fallback();
  });
  const title = await submitNewTrack(page);
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 }); // saved, not just uploading
  expect(puts).toEqual([
    { path: puts[0].path, ifNoneMatch: undefined },
    { path: puts[0].path, ifNoneMatch: "*" },
  ]);
  expect(await adminCountTracks(title)).toBe(1);
});

test("a PUT whose response was lost isn't sent again: the retry finds the stored object", async ({ page }) => {
  let puts = 0;
  await page.route(STORAGE, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    puts++;
    if (puts > 1) return route.fallback();
    await route.fetch(); // storage saves it…
    return route.abort("connectionreset"); // …but the browser never hears back
  });
  await submitNewTrack(page);
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 }); // saved, not just uploading
  expect(puts).toBe(1);
});

test("after two failed retries the row offers Try again", async ({ page }) => {
  let failures = 3; // the first PUT and both automatic retries
  await page.route(STORAGE, (route) => {
    if (route.request().method() === "PUT" && failures > 0) {
      failures--;
      return route.abort("connectionreset");
    }
    return route.fallback();
  });
  const title = await submitNewTrack(page);
  await expect(page.getByText("Retrying (1 of 2)")).toBeVisible();
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible({ timeout: 15_000 });
  expect(failures).toBe(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 }); // saved, not just uploading
  expect(await adminCountTracks(title)).toBe(1);
});

test("a re-signed PUT sent without If-None-Match fails its signature", async ({ page }) => {
  const statuses: number[] = [];
  await page.route(STORAGE, async (route) => {
    const req = route.request();
    if (req.method() !== "PUT") return route.fallback();
    if (statuses.length === 0) {
      statuses.push(0);
      return route.abort("connectionreset");
    }
    const headers = { ...req.headers() };
    expect(headers["if-none-match"]).toBe("*");
    delete headers["if-none-match"];
    const res = await route.fetch({ headers });
    statuses.push(res.status());
    return route.fulfill({ response: res });
  });
  await submitNewTrack(page);
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible({ timeout: 15_000 });
  expect(statuses).toEqual([0, 403]); // a 403 isn't retried
});

test("re-signing the key of a saved version is refused", async ({ page }) => {
  // Let one PUT drop so the retry calls resignUpload, and keep that call to send again once the version is saved.
  let dropped = false;
  await page.route(STORAGE, (route) => {
    if (route.request().method() !== "PUT" || dropped) return route.fallback();
    dropped = true;
    return route.abort("connectionreset");
  });
  let call: ActionCall | null = null;
  let args: unknown[] = [];
  await page.route("**/*", (route) => {
    const req = route.request();
    if (call || req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    const sent = JSON.parse(req.postData() ?? "null") as unknown;
    if (!Array.isArray(sent) || !sent[0] || !isResignUpload(sent[0] as Record<string, unknown>)) return route.fallback();
    call = { url: req.url(), headers: req.headers() };
    args = sent;
    return route.fallback();
  });
  await submitNewTrack(page);
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 }); // saved, not just uploading
  expect(call).not.toBeNull();
  // The same key, now held by a saved version: no URL.
  expect(await replayAction(page.request, call!, args)).toEqual({ ok: false, error: "This upload is already saved.", retryable: false });
});
