import "server-only";
import { workerPoke } from "@/lib/audio-job-rules";

// Starts the audio worker route from a Server Action (ADR 0026, point 6). Its own module, apart from audio-worker.ts,
// so the pages whose actions call it don't import (or have traced into their function) ffmpeg: only the route runs it.

/**
 * Starts the worker route for an upload, a Try again (ADR 0026, point 6) or a delete (ADR 0027, point 4), from after(): the request workerPoke
 * builds from the environment alone (never from the calling request, so the key can't be sent to an address the caller
 * names). The route answers 202 and encodes in its own function; this waits only for that answer. Never throws; a
 * poke that fails is left to pg_cron's on production, and to Try again elsewhere.
 */
export async function pokeAudioWorker(from: "upload" | "retry" | "delete"): Promise<void> {
  const poke = workerPoke(
    {
      // Referenced literally: NEXT_PUBLIC_* is inlined at build time.
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
      VERCEL_ENV: process.env.VERCEL_ENV,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
      NODE_ENV: process.env.NODE_ENV,
      AUDIO_WORKER_KEY: process.env.AUDIO_WORKER_KEY,
      VERCEL_AUTOMATION_BYPASS_SECRET: process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
    },
    from,
  );
  if (!poke) {
    console.error("audio worker: AUDIO_WORKER_KEY is not set");
    return;
  }
  try {
    const res = await fetch(poke.url, {
      method: "POST",
      headers: poke.headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status !== 202) console.error(`audio worker (${from}): poke answered ${res.status}`);
  } catch (e) {
    console.error(`audio worker (${from}): poke failed:`, e instanceof Error ? e.message : e);
  }
}
