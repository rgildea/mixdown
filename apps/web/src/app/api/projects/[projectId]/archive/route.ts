import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { parseArchive } from "@/lib/project-rules";

// PUT /api/projects/:projectId/archive (#136, ADR 0016): `{ archived: true }` archives, `{ archived: false }`
// unarchives. A Route Handler, not a Server Action (#72), so a public endpoint: it checks the origin and the session,
// then writes through RLS (members of the project's workspace only; anyone else matches no row). Archiving again
// moves the date to now.

type ArchiveResult = { ok: true } | { ok: false; error: string };
const json = (body: ArchiveResult, status = 200) => Response.json(body, { status });
const BAD = { ok: false as const, error: "Invalid request." };

export async function PUT(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/archive">) {
  if (!isSameOriginJson(request)) return json(BAD, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json(BAD, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);
  const parsed = parseArchive(await request.json().catch(() => null));
  if (!parsed.ok) return json(BAD, 400);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .update({ archived_at: parsed.value ? new Date().toISOString() : null })
    .eq("id", projectId)
    .select("id");
  if (error) console.error("PUT /api/projects/:id/archive:", error.code, error.message);
  if (error) return json({ ok: false, error: "Couldn't save. Try again." }, 500);
  if (!data.length) return json({ ok: false, error: "You can't change this project." }, 403);
  return json({ ok: true });
}
