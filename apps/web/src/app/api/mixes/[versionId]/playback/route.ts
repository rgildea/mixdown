import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback } from "@/lib/r2";
import { playbackObjectKey } from "@/lib/version-rules";

// GET /api/mixes/:versionId/playback (#72): a fresh signed GET for a mix, so a player left open past
// the URL's 1 h expiry can carry on without reloading the page. As on the pages (ADR 0003), the URL is
// signed only after reading the version with the user's own session: RLS decides (a studio member, or
// a client whose link is still active). Not visible, missing and revoked all answer 404. An AIFF version plays its FLAC
// copy (ADR 0021, #305).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "cache-control": "no-store" };

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/mixes/[versionId]/playback">) {
  const { versionId } = await ctx.params;
  if (!UUID.test(versionId)) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Your session ended." }, { status: 401, headers: noStore });

  const supabase = await createClient();
  const { data: mix, error } = await supabase.from("mix_versions").select("object_key, playback_object_key").eq("id", versionId).maybeSingle();
  if (error) {
    console.error("GET playback:", error.code, error.message);
    return Response.json({ error: "Couldn't load the mix." }, { status: 500, headers: noStore });
  }
  if (!mix) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  return Response.json({ url: await presignPlayback(playbackObjectKey(mix)) }, { headers: noStore });
}
