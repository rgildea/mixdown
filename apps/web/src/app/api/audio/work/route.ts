import { after, type NextRequest } from "next/server";
import { audioKeyMatches, runAudioWorkLogged } from "@/lib/audio-worker";

// POST /api/audio/work (ADR 0026, #455). pg_cron pokes it every minute through pg_net on production, with the worker
// key from Vault, when a job is due (retries, and jobs whose first run died). A missing or wrong key gets 401 at once:
// no RPC, no ffmpeg. With the right key it answers 202 straight away and works in after(), so nothing depends on pg_net
// staying connected. Uploads don't come through here: finishUpload runs the worker itself.

export const maxDuration = 800;

export async function POST(request: NextRequest) {
  if (!audioKeyMatches(request.headers.get("x-audio-worker-key"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  after(() => runAudioWorkLogged("cron"));
  return Response.json({ ok: true }, { status: 202 });
}
