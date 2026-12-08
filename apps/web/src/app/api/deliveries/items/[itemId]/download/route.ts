import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignDownload } from "@/lib/r2";
import { attachmentDisposition } from "@/lib/download-rules";
import { isUuid } from "@/lib/comment-rules";
import { downloadRefusal } from "@/lib/delivery-rules";

// GET /api/deliveries/items/:itemId/download (#359, ADR 0025): a short-lived signed GET for one delivered file, saved
// under the file name it was released with. download_delivery_item decides, with the caller's own session: a studio
// member or a guest whose link is live, the delivery still the active one, and free (Require payment stays locked until
// #94 marks it paid). It writes the download log row before handing back the key, so every URL signed here is logged
// (ADR 0003: sign only after a checked read). The Files card fetches this and then opens the URL, so a refusal shows in
// the page rather than as a JSON tab. Download all (#384) asks here for each file of its zip in turn, with `?zip=<id>`
// (the zip's own id, made in the browser), so the log groups a zip's rows into one entry.

const noStore = { "cache-control": "no-store" };
const json = (body: { url: string } | { error: string }, status = 200) => Response.json(body, { status, headers: noStore });

export async function GET(request: NextRequest, ctx: RouteContext<"/api/deliveries/items/[itemId]/download">) {
  const { itemId } = await ctx.params;
  const zip = request.nextUrl.searchParams.get("zip");
  if (!isUuid(itemId) || (zip !== null && !isUuid(zip))) return json({ error: "Not found." }, 404);
  const user = await getSessionUser();
  if (!user) return json({ error: "Your session ended. Reload the page." }, 401);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("download_delivery_item", { p_item_id: itemId, p_zip_id: zip ?? undefined }).maybeSingle();
  if (error || !data) {
    const refusal = downloadRefusal(error?.code);
    if (refusal.status === 500) console.error("GET delivery download:", error?.code, error?.message);
    return json({ error: refusal.error }, refusal.status);
  }
  return json({ url: await presignDownload(data.object_key, attachmentDisposition(data.file_name)) });
}
