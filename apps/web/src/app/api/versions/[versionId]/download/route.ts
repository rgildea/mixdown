import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignDownload } from "@/lib/r2";
import { attachmentDisposition, DOWNLOADS_OFF, NOT_CURRENT } from "@/lib/download-rules";
import { currentVersion } from "@/lib/version-rules";
import { downloadRefusal } from "@/lib/delivery-rules";

// GET /api/versions/:versionId/download (#92, mockup A): a short-lived signed GET that saves a version's original, exactly
// as uploaded, under its original file name (RG, 2026-12-01). The key is the original's `object_key`, never an AIFF's
// FLAC playback copy (ADR 0021). As for playback (ADR 0003), it is signed only after reading the version with the
// user's own session: RLS decides (a studio member, or a client whose link is still active), and not visible, missing
// and revoked all answer 404. Only the track's current version (#90) downloads; any other answers 409. That is a UX
// rule, not a boundary: older versions still stream, and for every format but AIFF (whose playback copy is a FLAC)
// the playback URL is the original file (ADR 0021). Keeping originals back needs an ADR 0003 amendment with the
// download switch (Delivery, #357). The player fetches this and then opens the URL, so a refusal shows in the page
// rather than as a JSON tab. A version the active delivery lists downloads through download_delivery_item (#359, ADR
// 0025): locked for a client while Require payment is unpaid, and logged, as from the Files card. Any other version
// downloads only when version_audio gives its key (#427): studio members, and clients on a project with downloads before
// release on (Open); 403 otherwise (Listen only, Preview).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "cache-control": "no-store" };
const json = (body: { url: string } | { error: string }, status = 200) => Response.json(body, { status, headers: noStore });

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/versions/[versionId]/download">) {
  const { versionId } = await ctx.params;
  if (!UUID.test(versionId)) return json({ error: "Not found." }, 404);
  const user = await getSessionUser();
  if (!user) return json({ error: "Your session ended. Reload the page." }, 401);

  const supabase = await createClient();
  const { data: version, error } = await supabase
    .from("versions")
    .select("id, track_id, original_filename")
    .eq("id", versionId)
    .maybeSingle();
  if (error) {
    console.error("GET download:", error.code, error.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (!version) return json({ error: "Not found." }, 404);

  // The current version as the pages pick it: the one the track names, else the latest.
  const { data: track, error: trackError } = await supabase
    .from("tracks")
    .select("current_version_id, versions!versions_track_id_fkey (id, version_number)")
    .eq("id", version.track_id)
    .maybeSingle();
  if (trackError || !track) {
    if (trackError) console.error("GET download track:", trackError.code, trackError.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (currentVersion(track.versions, track.current_version_id)?.id !== version.id) return json({ error: NOT_CURRENT }, 409);

  const delivered = await supabase.rpc("delivery_item_for_version", { p_version_id: version.id });
  if (delivered.error) {
    console.error("GET download delivered:", delivered.error.code, delivered.error.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (delivered.data) {
    const { data, error: itemError } = await supabase.rpc("download_delivery_item", { p_item_id: delivered.data }).maybeSingle();
    if (itemError || !data) {
      const refusal = downloadRefusal(itemError?.code);
      if (refusal.status === 500) console.error("GET download delivered item:", itemError?.code, itemError?.message);
      return json({ error: refusal.error }, refusal.status);
    }
    return json({ url: await presignDownload(data.object_key, attachmentDisposition(data.file_name)) });
  }

  const { data: audio, error: audioError } = await supabase.rpc("version_audio", { p_version_ids: [version.id] }).maybeSingle();
  if (audioError) {
    console.error("GET download audio:", audioError.code, audioError.message);
    return json({ error: "Couldn't get the file. Try again." }, 500);
  }
  if (!audio?.download_key) return json({ error: DOWNLOADS_OFF }, 403);
  return json({ url: await presignDownload(audio.download_key, attachmentDisposition(version.original_filename)) });
}
