"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { useProjectPlayer } from "@/components/project-player";
import { heardBetween, type Heard } from "@/lib/play-rules";
import { useReview } from "./review-context";

/** How often the time heard is saved while it plays: a page that dies loses no more than this (RG, 2026-12-24). */
const SAVE_EVERY_MS = 15_000;

/**
 * Tells the studio how much of each version the client heard (#454, ADR 0033). It follows what's audible, an `<audio>` or
 * the decoded play-through, and counts for the version that was sounding, also after a switch or an album join. Saved
 * every 15 seconds, on pause, on leaving and before a review goes (#956); a save that fails goes out with the next one.
 */
export function RecordPlays() {
  const { deck, snapshot } = useProjectPlayer();
  const audio = snapshot?.audio ?? null;
  /** Heard and not saved yet, in ms by version id. */
  const unsaved = useRef(new Map<string, number>());
  /** Saves on their way: a review waits for them. */
  const sending = useRef(new Set<Promise<void>>());
  const review = useReview();
  const setSavePlays = useEffectEvent(review.setSavePlays);

  useEffect(() => {
    if (!deck || !audio) return;
    const heard = unsaved.current;
    const onTheirWay = sending.current;
    const add = (versionId: string, ms: number) => heard.set(versionId, (heard.get(versionId) ?? 0) + ms);
    let last: (Heard & { versionId: string | undefined }) | null = null;

    const count = () => {
      const now = { versionId: deck.versionOf(audio), timeMs: audio.currentTime * 1000, clockMs: performance.now() };
      if (last && now.versionId && last.versionId === now.versionId) add(now.versionId, heardBetween(last, now));
      last = audio.paused ? null : now;
    };
    const save = () => {
      count();
      for (const [versionId, ms] of heard) {
        const heardMs = Math.round(ms);
        if (heardMs < 1) continue;
        heard.delete(versionId);
        // keepalive: it still goes out as the page closes.
        const saving = fetch(`/api/versions/${versionId}/played`, {
          method: "POST",
          keepalive: true,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ heardMs }),
        })
          .then((res) => {
            if (!res.ok) throw new Error(`status ${res.status}`);
          })
          .catch((e: unknown) => {
            console.warn("The studio wasn't told what played:", e);
            add(versionId, heardMs);
          })
          .finally(() => onTheirWay.delete(saving));
        onTheirWay.add(saving);
      }
    };
    const saved = async () => {
      await Promise.all(onTheirWay);
    };
    const onHidden = () => document.visibilityState === "hidden" && save();

    setSavePlays(() => {
      save();
      return saved();
    });
    count(); // it may be playing already: a version switch hands over mid-play
    const timer = setInterval(save, SAVE_EVERY_MS);
    audio.addEventListener("play", count);
    audio.addEventListener("timeupdate", count);
    audio.addEventListener("pause", save);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", save);
    return () => {
      clearInterval(timer);
      audio.removeEventListener("play", count);
      audio.removeEventListener("timeupdate", count);
      audio.removeEventListener("pause", save);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", save);
      save();
      setSavePlays(saved);
    };
  }, [deck, audio]);
  return null;
}
