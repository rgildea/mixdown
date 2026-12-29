// What a client played (#454, ADR 0033): how the browser counts the time heard, and how the studio's page words it
// (studio A in docs/specs/957-returning-client).

import { nameList } from "@/lib/review-rules";

/** Where an audible media was: its playhead, and the clock when it was read, both in ms. */
export type Heard = { timeMs: number; clockMs: number };

/** The player reports its time about 4 times a second, so a jump hides at most this much listening before it. */
const TICK_MS = 250;
/** How far the playhead may run ahead of the clock between two reports without counting as a jump. */
const DRIFT_MS = 100;

/**
 * How long was heard between two reports while playing: what the playhead moved, so a stall counts nothing. When it
 * jumped (a seek, a loop's wrap), the time that passed instead, at most one report's worth.
 */
export function heardBetween(from: Heard, to: Heard): number {
  const moved = to.timeMs - from.timeMs;
  const passed = to.clockMs - from.clockMs;
  return moved >= 0 && moved <= passed + DRIFT_MS ? moved : Math.min(passed, TICK_MS);
}

/** One client session's total on a version, as project_plays returns it. No name: they never typed one, a guest. */
export type Play = { user_id: string; name: string | null; heard_ms: number };

/**
 * "Played" from half the version's length heard, "partly" for anything less (RG, 2026-12-24). It's a total, so one part
 * looped for long enough counts as played. A version without a stored length can't be shown to reach half: partly.
 */
export function playedEnough(heardMs: number, durationMs: number | null): boolean {
  return durationMs !== null && heardMs * 2 >= durationMs;
}

type People = { names: string[]; guests: number };

/** How many names a list gives in full; with more people than this it gives two and counts the rest. */
const NAMES_SHOWN = 3;

/** "J.M.", "J.M. and a guest", "J.M., A.B. and 4 others". */
function people({ names, guests }: People): string {
  const guest = guests === 0 ? [] : [guests === 1 ? "a guest" : `${guests} guests`];
  if (names.length + guest.length <= NAMES_SHOWN) return nameList([...names, ...guest]);
  return nameList([...names.slice(0, 2), `${names.length - 2 + guests} others`]);
}

const some = (p: People) => p.names.length + p.guests > 0;

/**
 * Who played a version, who played part of it, and who of `everyone` didn't. People who typed the same name count once,
 * by whichever heard more: one person on a phone and a laptop is two sessions (ADR 0005).
 */
function groups(plays: readonly Play[], durationMs: number | null, everyone: readonly Play[]) {
  const best = new Map<string, { name: string | null; level: "played" | "partly" | "not" }>();
  const key = (p: Play) => (p.name === null ? `guest:${p.user_id}` : `name:${p.name}`);
  for (const p of everyone) best.set(key(p), { name: p.name, level: "not" });
  for (const p of plays) {
    const played = playedEnough(p.heard_ms, durationMs);
    if (played || best.get(key(p))?.level !== "played") best.set(key(p), { name: p.name, level: played ? "played" : "partly" });
  }
  const of = (level: string): People => {
    const those = [...best.values()].filter((x) => x.level === level);
    const names = those.flatMap((x) => (x.name === null ? [] : [x.name]));
    return { names, guests: those.length - names.length };
  };
  return { played: of("played"), partly: of("partly"), not: of("not") };
}

/**
 * A track's line: who heard the most of its current version, "Played by J.M. and a guest", then "Partly played by J.M.",
 * and "Not played" only when nobody has. So one person's second device doesn't put a false "not played" on the row.
 */
export function playedLine(plays: readonly Play[], durationMs: number | null): string {
  const g = groups(plays, durationMs, []);
  if (some(g.played)) return `Played by ${people(g.played)}`;
  if (some(g.partly)) return `Partly played by ${people(g.partly)}`;
  return "Not played";
}

/** playedLine's words naming the version, for a line beside another one (#988): "v3 played by J.M.", "v3 not played". */
export function playedVersionLine(versionNumber: number, line: string): string {
  return `v${versionNumber} ${line[0].toLowerCase()}${line.slice(1)}`;
}

/**
 * A version's line in the picker, which also says who hasn't: "Partly played by J.M., not by a guest". `everyone`: each
 * play in the project, so whoever played anything in it.
 */
export function playedDetail(plays: readonly Play[], durationMs: number | null, everyone: readonly Play[]): string {
  if (plays.length === 0) return "Not played";
  const g = groups(plays, durationMs, everyone);
  const line = [
    some(g.played) && `played by ${people(g.played)}`,
    some(g.partly) && `partly ${some(g.played) ? "" : "played "}by ${people(g.partly)}`,
    some(g.not) && `not by ${people(g.not)}`,
  ]
    .filter(Boolean)
    .join(", ");
  return line[0].toUpperCase() + line.slice(1);
}
