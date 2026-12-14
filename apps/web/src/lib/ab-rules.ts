// The A/B button (#651, spec docs/specs/141-reference-tracks section 1): where one press goes. Generic over ids, so a
// reference (#652) can be a target too. Pure so every edge case has a unit test.

/**
 * Where A/B flips to from `playingId`: the one heard just before it (`lastHeardId`) while it's still in the list, else
 * the one below the playing one in the picker's order (`orderedIds`, top first), else the one above it (the playing
 * one is the bottom). Null when there's nothing to flip to (one entry), which hides the button.
 */
export function abTarget(
  orderedIds: readonly string[],
  playingId: string,
  lastHeardId: string | null,
): string | null {
  if (lastHeardId !== null && lastHeardId !== playingId && orderedIds.includes(lastHeardId)) return lastHeardId;
  const i = orderedIds.indexOf(playingId);
  if (i === -1) return null;
  return orderedIds[i + 1] ?? orderedIds[i - 1] ?? null;
}
