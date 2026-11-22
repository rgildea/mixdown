import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";

// POST /api/songs/:songId/current-version { versionId } (#90): makes a version the song's current one.
// A Route Handler, not a Server Action, so the playing mix isn't re-rendered (#72). It's a public endpoint:
// RLS decides who may (studio members; clients and other studios update nothing), and the composite FK
// refuses another song's version.

type Result = { ok: true } | { ok: false; error: string };
const json = (body: Result, status = 200) => Response.json(body, { status });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest, ctx: RouteContext<"/api/songs/[songId]/current-version">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);

  const { songId } = await ctx.params;
  let versionId: unknown;
  try {
    versionId = ((await request.json()) as { versionId?: unknown } | null)?.versionId;
  } catch {
    versionId = undefined;
  }
  if (!UUID.test(songId) || typeof versionId !== "string" || !UUID.test(versionId)) {
    return json({ ok: false, error: "Invalid request." }, 400);
  }

  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("songs")
    .update({ current_version_id: versionId })
    .eq("id", songId)
    .select("id");
  // No row: not this user's song (RLS hides it or refuses the update). 23503: not this song's version.
  // 42501: no update privilege at all. All look the same, so nothing leaks about other studios' songs.
  if ((!error && data.length === 0) || error?.code === "23503" || error?.code === "42501") {
    return json({ ok: false, error: "You can't change this song's current version." }, 403);
  }
  if (error) {
    console.error("POST /api/songs/:id/current-version:", error.code, error.message);
    return json({ ok: false, error: "Couldn't change the current version. Try again." }, 500);
  }
  return json({ ok: true });
}
