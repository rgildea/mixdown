import { expect, test } from "@playwright/test";
import { heardBetween, playedDetail, playedEnough, playedLine, playedVersionLine, type Play } from "../src/lib/play-rules";

// What a client played (#454): the time heard between two reports of the player, and the studio's wording (RG, 2026-12-24).

const at = (timeMs: number, clockMs: number) => ({ timeMs, clockMs });

test("time heard is what the playhead moved", () => {
  expect(heardBetween(at(1000, 0), at(1250, 250))).toBe(250);
  // A report a little late or early against the clock.
  expect(heardBetween(at(1000, 0), at(1300, 250))).toBe(300);
  // A tab in the background, reported rarely.
  expect(heardBetween(at(1000, 0), at(16_000, 15_000))).toBe(15_000);
});

test("a stall counts nothing", () => {
  expect(heardBetween(at(1000, 0), at(1000, 5000))).toBe(0);
  expect(heardBetween(at(1000, 0), at(1100, 5000))).toBe(100);
});

test("a jump counts the time that passed, never the distance jumped", () => {
  expect(heardBetween(at(1000, 0), at(60_000, 200))).toBe(200);
  // Back to the start of a loop.
  expect(heardBetween(at(9900, 0), at(1000, 200))).toBe(200);
  // Unknown for longer than a report: at most one report's worth.
  expect(heardBetween(at(9900, 0), at(1000, 5000))).toBe(250);
});

test("Played starts at half the length", () => {
  expect(playedEnough(30_000, 60_000)).toBe(true);
  expect(playedEnough(29_999, 60_000)).toBe(false);
  expect(playedEnough(31_000, 61_999)).toBe(true);
  // No stored length: half can't be shown.
  expect(playedEnough(600_000, null)).toBe(false);
});

const LENGTH = 100_000;
const play = (user_id: string, name: string | null, heard_ms: number): Play => ({ user_id, name, heard_ms });
const jm = (ms: number) => play("1", "J.M.", ms);
const guest = (ms: number, id = "2") => play(id, null, ms);

test("a track's line names who heard the most, and says Not played only when nobody has", () => {
  expect(playedLine([], LENGTH)).toBe("Not played");
  expect(playedLine([jm(1)], LENGTH)).toBe("Partly played by J.M.");
  expect(playedLine([jm(50_000)], LENGTH)).toBe("Played by J.M.");
  expect(playedLine([jm(50_000), guest(60_000)], LENGTH)).toBe("Played by J.M. and a guest");
  expect(playedLine([jm(50_000), guest(1000)], LENGTH)).toBe("Played by J.M.");
  expect(playedLine([guest(1000), guest(2000, "3")], LENGTH)).toBe("Partly played by 2 guests");
});

test("a delivery render's line names the approved version it's about (#988)", () => {
  expect(playedVersionLine(3, playedLine([jm(50_000)], LENGTH))).toBe("v3 played by J.M.");
  expect(playedVersionLine(3, playedLine([jm(1)], LENGTH))).toBe("v3 partly played by J.M.");
  expect(playedVersionLine(3, playedLine([], LENGTH))).toBe("v3 not played");
});

test("many people: three in full, then two and a count", () => {
  const named = ["A.", "B.", "C.", "D."].map((n) => play(n, n, LENGTH));
  expect(playedLine(named.slice(0, 3), LENGTH)).toBe("Played by A., B. and C.");
  expect(playedLine([...named.slice(0, 2), guest(LENGTH), guest(LENGTH, "3")], LENGTH)).toBe("Played by A., B. and 2 guests");
  expect(playedLine(named, LENGTH)).toBe("Played by A., B. and 2 others");
  expect(playedLine([...named, guest(LENGTH)], LENGTH)).toBe("Played by A., B. and 3 others");
});

test("one name on two devices is said once, by whichever heard more", () => {
  const phone = play("9", "J.M.", 1000);
  expect(playedLine([jm(60_000), phone], LENGTH)).toBe("Played by J.M.");
  expect(playedDetail([jm(60_000), phone], LENGTH, [jm(60_000), phone])).toBe("Played by J.M.");
  expect(playedDetail([phone, jm(60_000)], LENGTH, [phone, jm(60_000)])).toBe("Played by J.M.");
  // Only the phone played this version.
  expect(playedDetail([phone], LENGTH, [phone, jm(60_000)])).toBe("Partly played by J.M.");
});

test("the picker also says who hasn't, of everyone who played something in the project", () => {
  const everyone = [jm(1), guest(1), play("4", "S.P.", 1)];
  expect(playedDetail([], LENGTH, everyone)).toBe("Not played");
  expect(playedDetail([jm(1000)], LENGTH, [jm(1), guest(1)])).toBe("Partly played by J.M., not by a guest");
  expect(playedDetail([jm(60_000), guest(1000)], LENGTH, everyone)).toBe("Played by J.M., partly by a guest, not by S.P.");
  expect(playedDetail([jm(60_000), guest(60_000)], LENGTH, [jm(1), guest(1)])).toBe("Played by J.M. and a guest");
});
