import "client-only";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { PlaybackDeck, type DeckEvents, type DeckSnapshot } from "@/components/playback-deck";

const noDeck = () => () => {};

/**
 * The player's deck of audio elements (#159), built once the server-rendered `<audio>` in `slot` has hydrated.
 * `versionId` is the version on screen: the deck switches to it whenever it changes. Until the deck exists (the first
 * render), `snapshot` is null.
 */
export function usePlaybackDeck(slot: RefObject<HTMLElement | null>, initialVersionId: string, versionId: string, events: DeckEvents) {
  const [deck, setDeck] = useState<PlaybackDeck | null>(null);
  const eventsRef = useRef(events);
  useEffect(() => {
    eventsRef.current = events;
  });

  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    // Re-adopts the slot's element if React runs this twice (Strict Mode): it's whichever one was audible.
    const d = new PlaybackDeck(el, initialVersionId, () => eventsRef.current);
    setDeck(d);
    return () => {
      d.destroy();
      setDeck(null);
    };
    // One deck per player: a new upload re-mounts the player (VersionCard keys it by the latest version).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    deck?.switchTo(versionId);
  }, [deck, versionId]);

  const snapshot: DeckSnapshot | null = useSyncExternalStore(
    deck?.subscribe ?? noDeck,
    () => deck?.getSnapshot() ?? null,
    () => null,
  );
  return { deck, snapshot };
}
