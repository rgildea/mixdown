import type { Page } from "@playwright/test";

// What's audible on a project page (#658): its <audio>, or the decoded play-through once a track has handed over to it
// (ADR 0029). Read from the deck's test hook (`window.__mixdownDeck`), so a test needn't know which.

type Media = { paused: boolean; ended: boolean; currentTime: number; duration: number; output?: unknown };
type Win = Window & { __mixdownDeck?: { getSnapshot(): { audio: Media } } };

export type HeardState = { paused: boolean; ended: boolean; t: number; d: number; decoded: boolean };

/** What's audible: paused, ended, time and length, and whether it's the decoded play-through. */
export function heard(page: Page): Promise<HeardState> {
  return page.evaluate(() => {
    const a = (window as Win).__mixdownDeck!.getSnapshot().audio;
    return { paused: a.paused, ended: a.ended, t: a.currentTime, d: a.duration, decoded: a.output !== undefined };
  });
}

/** True while something plays. */
export const heardPlaying = async (page: Page) => {
  const s = await heard(page);
  return !s.paused && !s.ended;
};

/** Moves what's audible to `seconds` before its end; false while its length isn't known yet. */
export function seekFromEnd(page: Page, seconds: number): Promise<boolean> {
  return page.evaluate((s) => {
    const a = (window as Win).__mixdownDeck!.getSnapshot().audio;
    if (!Number.isFinite(a.duration)) return false;
    a.currentTime = a.duration - s;
    return true;
  }, seconds);
}
