// New-version emails to the studio (#286, ADR 0014 point 9, approved mockup 286-email).
import { expect, test } from "@playwright/test";
import {
  clientVersionSubject,
  renderClientVersionEmail,
  renderVersionEmail,
  uploaderNames,
  versionLabel,
  versionSubject,
  type EmailVersion,
} from "../src/lib/email-templates";

const ver = (n: number, version_number: number, over: Partial<EmailVersion> = {}): EmailVersion => ({
  n,
  track_id: `71000000-0000-4000-8000-00000000000${n}`,
  title: ["Headlights", "Overpass", "Long way round", "Coastline"][n - 1],
  version_number,
  name: ["Vocal up", "Snare down", "Wider", "Coastline_mix1"][n - 1],
  uploader: "K.L.",
  created_at: `2026-12-02T21:4${n}:00Z`,
  ...over,
});
const URL = "https://mixdown.example/projects/70000000-0000-4000-8000-000000000001";
const group = (versions: EmailVersion[], studio: string | null = "Northside Studio") => ({ project_title: "Night drive", studio, versions });

test("subjects: several versions, one version, and a new track", () => {
  expect(versionSubject("Night drive", [ver(1, 4), ver(2, 3), ver(4, 1)])).toBe("Night drive: 3 new versions from K.L.");
  expect(versionSubject("Night drive", [ver(1, 4)])).toBe("Night drive: K.L. uploaded v4 of Headlights");
  expect(versionSubject("Night drive", [ver(4, 1)])).toBe("Night drive: K.L. added a new track, Coastline");
});

test("uploader names: distinct, in the order they first uploaded", () => {
  expect(uploaderNames([ver(2, 3, { uploader: "D.M.", created_at: "2026-12-02T21:50:00Z" }), ver(1, 4), ver(3, 2)])).toBe("K.L. and D.M.");
  expect(uploaderNames([ver(1, 4)])).toBe("K.L.");
});

test("version label: number and name, or New track for a first version", () => {
  expect(versionLabel(ver(1, 4))).toBe("v4 · Vocal up");
  expect(versionLabel(ver(4, 1))).toBe("v1 · New track");
});

test("an album email lists the tracks in project order and opens the project", () => {
  const m = renderVersionEmail(group([ver(4, 1), ver(2, 3), ver(1, 4)]), URL);
  expect(m.subject).toBe("Night drive: 3 new versions from K.L.");
  const lines = m.text.split("\n");
  expect(lines[0]).toBe("3 new versions in Night drive");
  expect(lines[1]).toBe("Uploaded by K.L.");
  expect(lines.slice(3, 6)).toEqual(["01 Headlights  v4 · Vocal up", "02 Overpass  v3 · Snare down", "04 Coastline  v1 · New track"]);
  expect(m.text).toContain(`Open Night drive (sign-in needed):\n${URL}`);
  expect(m.text).toContain("You're getting this because you're a member of Northside Studio on Mixdown.");
  expect(m.html.indexOf("Headlights")).toBeLessThan(m.html.indexOf("Overpass"));
  expect(m.html).toContain("New track");
  // A first version's name is its file name: not shown.
  expect(m.html).not.toContain("Coastline_mix1");
  expect(m.html).toContain(`href="${URL}"`);
});

test("a one-version email names the uploader and track and opens that track", () => {
  const m = renderVersionEmail(group([ver(1, 4)]), URL);
  expect(m.text.split("\n").slice(0, 2)).toEqual(["K.L. uploaded v4 of Headlights", "Night drive"]);
  const track = `${URL}?track=71000000-0000-4000-8000-000000000001`;
  expect(m.text).toContain(`Open Headlights (sign-in needed):\n${track}`);
  expect(m.html).toContain(`href="${track}"`);
  // A project URL that already has a query string gets &track=.
  expect(renderVersionEmail(group([ver(1, 4)]), `${URL}?a=1`).text).toContain(`${URL}?a=1&track=71000000-0000-4000-8000-000000000001\n`);
});

test("no studio name says your studio", () => {
  expect(renderVersionEmail(group([ver(1, 4)], null), URL).text).toContain("a member of your studio on Mixdown");
});

test("every engineer-written value is escaped", () => {
  const m = renderVersionEmail(
    { project_title: "<b>Night</b>", studio: "A & B", versions: [ver(1, 4, { title: "<img src=x>", name: "\"loud\" <mix>", uploader: "<K.L.>" }), ver(2, 2)] },
    URL,
  );
  expect(m.html).not.toContain("<img src=x>");
  expect(m.html).not.toContain("<b>Night</b>");
  expect(m.html).toContain("&lt;img src=x&gt;");
  expect(m.html).toContain("&quot;loud&quot; &lt;mix&gt;");
  expect(m.html).toContain("A &amp; B");
  expect(m.html).toContain("&lt;K.L.&gt;");
});

// New-version emails to a client who asked for them (#262, ADR 0014 point 10, approved mockup 262-email).
const REVIEW = "https://mixdown.example/s/tok-first";
const UNSUB = "https://mixdown.example/unsubscribe/2b0f0000-0000-4000-8000-000000000001";

test("client subjects: several versions, one version, and no studio name", () => {
  expect(clientVersionSubject("Night drive", "Northside Studio", [ver(1, 4), ver(2, 3)])).toBe("New mixes of Night drive from Northside Studio");
  expect(clientVersionSubject("Night drive", "Northside Studio", [ver(1, 4)])).toBe("New mix of Headlights from Northside Studio");
  expect(clientVersionSubject("Night drive", null, [ver(1, 4)])).toBe("New mix of Headlights from your engineer");
});

test("a client email lists the tracks, opens the review link and can be unsubscribed", () => {
  const m = renderClientVersionEmail(group([ver(2, 3), ver(1, 4)]), REVIEW, UNSUB);
  const lines = m.text.split("\n");
  expect(lines.slice(0, 2)).toEqual(["New mixes of Night drive are ready", "From Northside Studio"]);
  expect(lines.slice(3, 5)).toEqual(["01 Headlights  v4 · Vocal up", "02 Overpass  v3 · Snare down"]);
  expect(m.text).toContain(`Listen and review: ${REVIEW}`);
  expect(m.text).toContain("This is the review link Northside Studio shared with you.");
  expect(m.text).toContain("You asked for an email when there's a new version of Night drive.");
  expect(m.text.endsWith(`Unsubscribe: ${UNSUB}`)).toBe(true);
  expect(m.html).toContain(`href="${REVIEW}"`);
  expect(m.html).toContain(`href="${UNSUB}"`);
  // No uploader, no time and no sign-in hint: a client has no account (RG, 2026-12-02).
  expect(m.text).not.toContain("K.L.");
  expect(m.html).not.toContain("K.L.");
  expect(m.text).not.toContain("21:4");
  expect(m.html).not.toContain("sign-in");
  expect(m.html.indexOf("Headlights")).toBeLessThan(m.html.indexOf("Overpass"));
});

test("a one-version client email names the track; without a studio name it says your engineer", () => {
  const m = renderClientVersionEmail(group([ver(1, 4)], null), REVIEW, UNSUB);
  expect(m.text.split("\n").slice(0, 2)).toEqual(["A new mix of Headlights is ready", "From your engineer"]);
  expect(m.text).toContain("This is the review link your engineer shared with you.");
  expect(m.html).toContain("This button opens the review link your engineer shared with you.");
});

test("the client email escapes what the studio and client typed", () => {
  const m = renderClientVersionEmail(
    { project_title: "<b>Night</b>", studio: "A & B", versions: [ver(1, 4, { title: "<i>x</i>" })] },
    REVIEW,
    UNSUB,
  );
  expect(m.html).not.toContain("<b>Night</b>");
  expect(m.html).not.toContain("<i>x</i>");
  expect(m.html).toContain("A &amp; B");
});

test("studio and client version emails declare English for screen readers (#692)", () => {
  expect(renderVersionEmail(group([ver(1, 4)]), URL).html).toMatch(/^<!doctype html><html lang="en">/);
  expect(renderClientVersionEmail(group([ver(1, 4)]), REVIEW, UNSUB).html).toMatch(/^<!doctype html><html lang="en">/);
});
