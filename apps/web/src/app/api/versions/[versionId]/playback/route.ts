import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback, statObject } from "@/lib/r2";
import { MISSING_STATUS, NOT_READY_STATUS } from "@/lib/playback-problem-rules";

// GET /api/versions/:versionId/playback (#72): a fresh signed GET for a mix, so a player left open past
// the URL's 1 h expiry can carry on without reloading the page. As on the pages (ADR 0003), the URL is
// signed only after reading the version with the user's own session: RLS decides (a studio member, or
// a client whose link is still active). Not visible, missing and revoked all answer 404. An AIFF version plays its FLAC
// copy (ADR 0021, #305). Which file is the database's call (version_audio, #427): the original, or on a Preview project
// the client preview; a client on Preview asking for a version whose preview isn't made yet gets 409, never the original.
//
// `?check=1` (#38): the player asks after its audio failed, to tell a missing file from a format the browser can't play
// (browsers report a 404 as an unsupported format). It first checks the object exists in storage: 410 if it doesn't.
// Only after a failure, so ordinary plays and switches cost no storage request.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "cache-control": "no-store" };

export async function GET(request: NextRequest, ctx: RouteContext<"/api/versions/[versionId]/playback">) {
  const { versionId } = await ctx.params;
  if (!UUID.test(versionId)) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Your session ended." }, { status: 401, headers: noStore });

  const supabase = await createClient();
  const { data: audio, error } = await supabase.rpc("version_audio", { p_version_ids: [versionId] }).maybeSingle();
  if (error) {
    console.error("GET playback:", error.code, error.message);
    return Response.json({ error: "Couldn't load the mix." }, { status: 500, headers: noStore });
  }
  if (!audio) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  const key = audio.object_key;
  if (!key) return Response.json({ error: "Not ready yet." }, { status: NOT_READY_STATUS, headers: noStore });
  if (request.nextUrl.searchParams.get("check") === "1") {
    try {
      if (!(await statObject(key))) return Response.json({ error: "The file is missing." }, { status: MISSING_STATUS, headers: noStore });
    } catch (e) {
      console.error("GET playback check:", e);
      return Response.json({ error: "Couldn't load the mix." }, { status: 500, headers: noStore });
    }
  }
  return Response.json({ url: await presignPlayback(key) }, { headers: noStore });
}
