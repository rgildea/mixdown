// "Files are ready" email to clients (#456, ADR 0014 point 12, approved mockups 456-*).
import { expect, test } from "@playwright/test";
import { filesCountLine, filesSubject, filesUnlockLine, renderClientFilesEmail, type EmailFiles } from "../src/lib/email-templates";

const MB = 1024 * 1024;
const files = (over: Partial<EmailFiles> = {}): EmailFiles => ({
  delivery_id: "45600000-0000-4000-8000-000000000001",
  paid: true,
  updated: false,
  total_bytes: 30 * MB,
  items: [
    { kind: "file", position: 3, track_title: null, file_name: "credits.pdf" },
    { kind: "version", position: 1, track_title: "Low Tide", file_name: "low_tide_master_gapless.mp3" },
    { kind: "version", position: 2, track_title: "Paper <Lanterns>", file_name: "paper_lanterns_mix1.mp3" },
  ],
  ...over,
});
const REVIEW = "https://mixdown.example/s/tok";
const UNSUB = "https://mixdown.example/unsubscribe/abc";
const render = (f: EmailFiles, studio: string | null = "Northside Studio") =>
  renderClientFilesEmail({ project_title: "Paper Lanterns", studio, files: f }, REVIEW, UNSUB);

test("the three subjects, and the unpaid re-release that combines two", () => {
  expect(filesSubject("Paper Lanterns", { paid: true, updated: false })).toBe("Your files for Paper Lanterns are ready");
  expect(filesSubject("Paper Lanterns", { paid: false, updated: false })).toBe("Your files for Paper Lanterns are ready once paid");
  expect(filesSubject("Paper Lanterns", { paid: true, updated: true })).toBe("Updated files for Paper Lanterns are ready");
  expect(filesSubject("Paper Lanterns", { paid: false, updated: true })).toBe("Updated files for Paper Lanterns are ready once paid");
});

test("the count line: tracks and extra files, singular, and the total size", () => {
  expect(filesCountLine(files())).toBe("2 tracks and 1 extra file, 30 MB");
  expect(filesCountLine(files({ items: [files().items[1]], total_bytes: 5.5 * MB }))).toBe("1 track, 5.5 MB");
});

test("the unpaid line names the studio, or your engineer", () => {
  expect(filesUnlockLine("Northside Studio")).toBe("The files unlock once Northside Studio marks your payment as received.");
  expect(filesUnlockLine(null)).toBe("The files unlock once your engineer marks your payment as received.");
});

test("a paid email: subject as heading, tracks in order with their files, then extra files, the review link, no unlock line", () => {
  const m = render(files());
  expect(m.subject).toBe("Your files for Paper Lanterns are ready");
  expect(m.text).toContain("From Northside Studio · 2 tracks and 1 extra file, 30 MB");
  expect(m.text).toMatch(/01 Low Tide\s+low_tide_master_gapless\.mp3\n02 Paper <Lanterns>\s+paper_lanterns_mix1\.mp3\nExtra files: credits\.pdf/);
  expect(m.text).toContain(`Open your files: ${REVIEW}`);
  expect(m.text).toContain(`Unsubscribe: ${UNSUB}`);
  expect(m.text).not.toContain("unlock");
  expect(m.html).toContain(`href="${REVIEW}"`);
  expect(m.html).not.toContain("unlock");
  expect(m.html.indexOf("low_tide_master_gapless.mp3")).toBeLessThan(m.html.indexOf("credits.pdf"));
});

test("an unpaid email carries the unlock line in both parts", () => {
  const m = render(files({ paid: false }));
  expect(m.subject).toBe("Your files for Paper Lanterns are ready once paid");
  expect(m.text).toContain("The files unlock once Northside Studio marks your payment as received.");
  expect(m.html).toContain("The files unlock once Northside Studio marks your payment as received.");
});

test("studio-written values are escaped, and no studio name says your engineer", () => {
  const m = render(files(), null);
  expect(m.html).toContain("Paper &lt;Lanterns&gt;");
  expect(m.html).not.toContain("Paper <Lanterns>");
  expect(m.text).toContain("From your engineer");
  expect(m.text).toContain("This is the review link your engineer shared with you, where you can download each file.");
});

test("the files email declares English for screen readers (#692)", () => {
  expect(render(files()).html).toMatch(/^<!doctype html><html lang="en">/);
});
