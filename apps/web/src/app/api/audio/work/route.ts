import { after, type NextRequest } from "next/server";
import { audioKeyMatches, runAudioWorkLogged } from "@/lib/audio-worker";

// POST /api/audio/work (ADR 0026, point 6, #455). Poked two ways, both with the worker key: by finishUpload and Try
// again (pokeAudioWorker, after their response), and every minute by pg_cron through pg_net on production when a job
// is due (retries, and jobs whose first run died). A missing or wrong key gets 401 at once: no RPC, no ffmpeg. With the
// right key it answers 202 straight away and works in after(), so the caller never waits for an encode. ffmpeg is
// traced into this route only (next.config.ts).

export const maxDuration = 800;

export async function POST(request: NextRequest) {
  if (!audioKeyMatches(request.headers.get("x-audio-worker-key"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const from = request.headers.get("x-audio-worker-from");
  after(() => runAudioWorkLogged(from === "upload" || from === "retry" || from === "delete" ? from : "cron"));
  return Response.json({ ok: true }, { status: 202 });
}
