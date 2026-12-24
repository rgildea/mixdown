// Commenter avatars (#741): each person's letters and colour, worked out from the project's comments. E2E
// (comment-avatars.spec.ts) proves the list, the pins and both sides show the same ones.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { assignAvatars, authorKey, AVATAR_COLORS } from "../src/lib/avatar-rules";

/** One comment each, in order; the id is the place in the list. */
const people = (...names: string[]) => names.map((author_name, i) => ({ author_user_id: `u${i}`, author_name }));
const letters = (...names: string[]) => Object.values(assignAvatars(people(...names))).map((a) => a.letters);
const colors = (...names: string[]) => Object.values(assignAvatars(people(...names))).map((a) => a.color);

test("a person gets their name's first letter, and the colours go round in order", () => {
  expect(letters("jo", " Ana P.", "Élodie", "2 Tone", "ßen")).toEqual(["J", "A", "É", "2", "S"]);
  expect(colors("A", "B", "C", "D", "E", "F", "G")).toEqual([1, 2, 3, 4, 5, 6, 1]);
  expect(assignAvatars([])).toEqual({});
});

test("an accent stored as its own character stays on its letter", () => {
  expect(letters("\u00c9lodie".normalize("NFD"), "\u00c9lodie".normalize("NFD"))).toEqual(["\u00c9", "\u00c9l"]);
});

test("one person has one avatar, however many comments and whatever name they post under later", () => {
  const [a, b] = people("Jo", "Ana");
  const avatars = assignAvatars([a, b, a, { ...a, author_name: "Studio X" }]);
  expect(avatars).toEqual({ u0: { letters: "J", color: 1 }, u1: { letters: "A", color: 2 } });
});

test("a later comment never changes an earlier person's avatar", () => {
  const all = people("Jo", "Jan", "J.M.", "Jo", "Ana");
  const before = assignAvatars(all.slice(0, 3));
  expect(assignAvatars(all)).toMatchObject(before);
});

test("the same initial: the second gets two letters, first and last initial or the first two of one word", () => {
  expect(letters("Jo", "J.M.")).toEqual(["J", "JM"]);
  expect(letters("Jo", "Jan van Dyk")).toEqual(["J", "JD"]);
  expect(letters("Jo", "Jan")).toEqual(["J", "Ja"]);
  // The next choice when that pair is taken too, whatever its case; then a number.
  expect(letters("Jo", "J.A.", "Jan")).toEqual(["J", "JA", "Jn"]);
  expect(letters("Al", "Al", "Al", "Al")).toEqual(["A", "Al", "A2", "A3"]);
  expect(letters("J", "J")).toEqual(["J", "J2"]);
});

test("the same initial never shares a colour, until that initial has used them all", () => {
  // The seventh person would get colour 1 again, which the first J has.
  expect(colors("J", "B", "C", "D", "E", "F", "Jo")).toEqual([1, 2, 3, 4, 5, 6, 2]);
  const js = colors(...Array.from({ length: AVATAR_COLORS }, (_, i) => `J${i}`));
  expect(new Set(js).size).toBe(AVATAR_COLORS);
  expect(colors(...Array.from({ length: AVATAR_COLORS + 1 }, (_, i) => `J${i}`)).at(-1)).toBe(1);
});

test("a name with no letter or digit shows its first character", () => {
  expect(letters("🎸🎸", "🎸")).toEqual(["🎸", "🎸2"]);
});

test("a deleted account's comments go by their name", () => {
  expect(authorKey({ author_user_id: null, author_name: "Jo" })).toBe("name:Jo");
  expect(authorKey({ author_user_id: "u1", author_name: "Jo" })).toBe("u1");
});

// The contrast the design system promises (#698's rule): checked from the tokens themselves, in both themes.
const css = readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
for (const [theme, start] of [["dark", ":root,"], ["light", ':root[data-theme="light"] {']] as const) {
  test(`${theme}: letters are 4.5:1 on every pin and avatar, and each stands 3:1 off the surfaces behind it`, () => {
    const at = css.indexOf(start);
    const block = css.slice(at, css.indexOf("}", at));
    const token = (name: string) => {
      const hex = block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1];
      expect(hex, name).toBeDefined();
      return hex!;
    };
    const fills = [...Array.from({ length: AVATAR_COLORS }, (_, i) => `avatar-${i + 1}`), "marker-resolved"];
    for (const fill of fills) {
      expect(contrast(token(fill), token("on-avatar")), `letters on ${fill}`).toBeGreaterThanOrEqual(4.5);
      for (const s of ["surface", "surface-sunken", "accent-surface"])
        expect(contrast(token(fill), token(s)), `${fill} on ${s}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(token("foreground"), token("background")), "letters on the selected pin").toBeGreaterThanOrEqual(4.5);
  });
}
