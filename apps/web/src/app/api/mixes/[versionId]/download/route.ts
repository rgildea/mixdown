import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignDownload } from "@/lib/r2";
import { attachmentDisposition, NOT_CURRENT } from "@/lib/download-rules";
import { currentVersion } from "@/lib/version-rules";

// GET /api/mixes/:versionId/download (#92, mockup A): a short-lived signed GET that saves a version's original, exactly
// as uploaded, under its original file name (RG, 2026-12-01). The key is the original's `object_key`, never an AIFF's
// FLAC playback copy (ADR 0021). As for playback (ADR 0003), it is signed only after reading the version with the
// user's own session: RLS decides (a studio member, or a client whose link is still active), and not visible, missing
// and revoked all answer 404. Only the track's current version (#90) downloads; any other answers 409. That is a UX
// rule, not a boundary: older versions still stream, and for every format but AIFF (whose playback copy is a FLAC)
// the playback URL is the original file (ADR 0021). Keeping originals back needs an ADR 0003 amendment with the
// download switch (Delivery, #357). The player fetches this and then opens the URL, so a refusal shows in the page
// rather than as a JSON tab.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "cache-control": "no-store" };
const json = (body: { url: string } | { error: string }, status = 200) => Response.json(body, { status, headers: noStore });

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/mixes/[versionId]/download">) {
  const { versionId } = await ctx.params;
  if (!UUID.test(versionId)) return json({ error: "Not found." }, 404);
  const user = await getSessionUser();
  if (!user) return json({ error: "Your session ended. Reload the page." }, 401);

  const supabase = await createClient();
  const { data: mix, error } = await supabase
    .from("mix_versions")
    .select("id, song_id, object_key, original_filename")
    .eq("id", versionId)
    .maybeSingle();
  if (error) {
    console.error("GET download:", error.code, error.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (!mix) return json({ error: "Not found." }, 404);

  // The current version as the pages pick it: the one the song names, else the latest.
  const { data: song, error: songError } = await supabase
    .from("songs")
    .select("current_version_id, mix_versions!mix_versions_song_id_fkey (id, version_number)")
    .eq("id", mix.song_id)
    .maybeSingle();
  if (songError || !song) {
    if (songError) console.error("GET download song:", songError.code, songError.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (currentVersion(song.mix_versions, song.current_version_id)?.id !== mix.id) return json({ error: NOT_CURRENT }, 409);

  return json({ url: await presignDownload(mix.object_key, attachmentDisposition(mix.original_filename)) });
}
