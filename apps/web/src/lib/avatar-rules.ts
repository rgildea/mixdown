// Each commenter's avatar (#741): the letters and colour that mark their comments in the list and on the waveform.
// Nothing is stored: both are worked out from who commented on the project, in the order they first did.

/** How many avatar colours there are: `--avatar-1` to `--avatar-6` in globals.css. */
export const AVATAR_COLORS = 6;

/** One person's avatar: one or two letters, and a colour from 1 to AVATAR_COLORS. */
export type Avatar = { letters: string; color: number };

type Author = { author_user_id: string | null; author_name: string };

/** Who a comment is by, as the avatars' key. A deleted account leaves only the name. */
export const authorKey = (c: Author): string => c.author_user_id ?? `name:${c.author_name}`;

/**
 * Every commenter's avatar, by `authorKey`. `comments` is the whole project's, oldest first, without deleted ones, so a
 * new comment never changes an earlier person's avatar. A person gets their name's first letter; when someone before
 * them has it, two letters. Colours go round in order, but two people with the same initial never share one (until they
 * have used them all). A person who changes their name keeps the avatar of the first one.
 */
export function assignAvatars(comments: readonly Author[]): Record<string, Avatar> {
  const avatars: Record<string, Avatar> = {};
  const lettersTaken = new Set<string>();
  const colorsByInitial = new Map<string, Set<number>>();
  let people = 0;
  for (const c of comments) {
    const key = authorKey(c);
    if (key in avatars) continue;
    const options = letterOptions(c.author_name);
    let letters = options.find((o) => !lettersTaken.has(o.toUpperCase()));
    // Every pair in the name is taken (five people called Al): number them.
    for (let n = 2; letters === undefined; n++) if (!lettersTaken.has(`${options[0]}${n}`)) letters = `${options[0]}${n}`;
    lettersTaken.add(letters.toUpperCase());

    const used = colorsByInitial.get(options[0]) ?? new Set<number>();
    colorsByInitial.set(options[0], used);
    const inOrder = Array.from({ length: AVATAR_COLORS }, (_, i) => ((people + i) % AVATAR_COLORS) + 1);
    const color = inOrder.find((n) => !used.has(n)) ?? inOrder[0];
    used.add(color);

    avatars[key] = { letters, color };
    people++;
  }
  return avatars;
}

/** The letters a name can have, best first: "J"; then first and last initial, "JM"; then "Ja", "Jm" from the name itself. */
function letterOptions(name: string): string[] {
  // NFC: an accent typed as its own character stays part of its letter.
  const words = name.normalize("NFC").match(/[\p{L}\p{N}]+/gu);
  // A name with no letter or digit in it (an emoji): its first character.
  if (!words) return [[...name.trim()][0]];
  const first = upper([...words[0]][0]);
  const last = words.length > 1 ? [first + upper([...words[words.length - 1]][0])] : [];
  return [first, ...last, ...[...words.join("")].slice(1).map((l) => first + l.toLowerCase())];
}

/** One capital, also where a letter's capital is two ("ß"). */
const upper = (letter: string) => [...letter.toUpperCase()][0];
