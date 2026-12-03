// Upload progress away from the project page (#365, mockup A): the Projects row's label, the header indicator and its
// panel's lines. E2E (uploads-elsewhere.spec.ts) shows them on real uploads; these cover the counting and wording.
import { expect, test } from "@playwright/test";
import { bytesOf, indicator, panelLine, rowUploadLabel, runFraction, runProgress, type RunFile } from "../src/lib/upload-progress-rules";

const MB = 1024 * 1024;
const f = (state: RunFile["state"], size = 10 * MB, loaded = 0, title = "Tidewater", version: number | null = null): RunFile => ({
  state,
  size,
  loaded,
  title,
  version,
});

test("a run counts its files by state, and bytes over the files not failed", () => {
  const p = runProgress([f("done"), f("uploading", 10 * MB, 5 * MB), f("waiting"), f("failed", 99 * MB, 3 * MB)]);
  expect(p).toEqual({ uploading: 1, waiting: 1, done: 1, failed: 1, loaded: 15 * MB, total: 30 * MB });
  expect(runFraction(p)).toBe(0.5);
});

test("loaded never counts past the file's size, and an empty run is at 0", () => {
  expect(runProgress([f("uploading", 10, 25)]).loaded).toBe(10);
  expect(runFraction(runProgress([]))).toBe(0);
});

test("the Projects row says how many tracks have started out of the run, and the overall percent", () => {
  // The mockup's frame: 2 uploading, 3 waiting, 38% by bytes.
  const run = [f("uploading", 100, 90), f("uploading", 100, 100), f("waiting", 100), f("waiting", 100), f("waiting", 100)];
  expect(rowUploadLabel(runProgress(run))).toBe("Uploading 2 of 5 tracks · 38%");
  // Finished files still count, failed ones don't.
  expect(rowUploadLabel(runProgress([f("done", 100, 100), f("uploading", 100, 0), f("failed", 100)]))).toBe("Uploading 2 of 2 tracks · 50%");
  expect(rowUploadLabel(runProgress([f("waiting", 100)]))).toBe("Uploading 0 of 1 track · 0%");
});

test("the row's status comes back once nothing is pending, even with a failure", () => {
  expect(rowUploadLabel(runProgress([f("done"), f("done")]))).toBeNull();
  expect(rowUploadLabel(runProgress([f("done"), f("failed")]))).toBeNull();
  expect(rowUploadLabel(runProgress([]))).toBeNull();
});

test("bytes read as MB with one decimal, or KB for small files", () => {
  expect(bytesOf(58.1 * MB, 152.6 * MB)).toBe("58.1 of 152.6 MB");
  expect(bytesOf(0, 3 * MB)).toBe("0.0 of 3.0 MB");
  expect(bytesOf(100, 200)).toBe("0 of 1 KB");
});

test("a panel line while uploading says what's going and the bytes, plus any failure", () => {
  const going = [f("uploading", 50 * MB, 10 * MB), f("uploading", 50 * MB, 0), f("waiting", 50 * MB)];
  expect(panelLine(going)).toEqual({ text: "2 uploading, 1 waiting · 10.0 of 150.0 MB", tone: "progress" });
  expect(panelLine([f("waiting", MB)])).toEqual({ text: "1 waiting · 0.0 of 1.0 MB", tone: "progress" });
  expect(panelLine([f("uploading", MB), f("failed")]).text).toBe("1 uploading · 0.0 of 1.0 MB · 1 upload failed");
});

test("a panel line with nothing pending says what failed, else what was uploaded", () => {
  expect(panelLine([f("done"), f("failed"), f("failed")])).toEqual({ text: "2 uploads failed", tone: "failed" });
  expect(panelLine([f("done", MB, MB, "Tidewater", 3)])).toEqual({ text: "v3 of Tidewater uploaded", tone: "done" });
  expect(panelLine([f("done", MB, MB, "Tidewater", null)])).toEqual({ text: "1 track uploaded", tone: "done" });
  expect(panelLine([f("done"), f("done", MB, MB, "B", 1)])).toEqual({ text: "2 tracks uploaded", tone: "done" });
});

test("the indicator counts pending files across the other projects, with a bar by bytes", () => {
  const a = [f("uploading", 100, 50), f("waiting", 100)];
  const b = [f("waiting", 100), f("done", 100, 100)];
  expect(indicator([a, b], { justDone: false })).toEqual({ tone: "progress", label: "Uploading 3 tracks", short: "Uploading 3", fraction: 150 / 400 });
  expect(indicator([[f("waiting")]], { justDone: false })?.label).toBe("Uploading 1 track");
});

test("a failure turns the indicator red, even while others upload", () => {
  expect(indicator([[f("uploading")], [f("failed")]], { justDone: false })).toEqual({
    tone: "failed",
    label: "1 upload failed",
    short: "1 upload failed",
    fraction: null,
  });
  expect(indicator([[f("failed"), f("failed")]], { justDone: true })?.label).toBe("2 uploads failed");
});

test("all done shows Uploaded only for its few seconds, then nothing", () => {
  expect(indicator([[f("done")]], { justDone: true })).toEqual({ tone: "done", label: "Uploaded", short: "Uploaded", fraction: null });
  expect(indicator([[f("done")]], { justDone: false })).toBeNull();
  expect(indicator([], { justDone: false })).toBeNull();
});
