import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { checkVersionEmail, VERSION_EMAIL_CAP_CODE, VERSION_EMAIL_FULL, VERSION_EMAIL_INVALID } from "@/lib/version-email-rules";

// PUT /api/projects/:projectId/version-email {email}: a client sets, changes or (with null or "") turns off their own
// new-version email address (#262, ADR 0014 point 10). A Route Handler, not a Server Action, so the playing <audio>
// isn't re-rendered (#72). Public endpoint: set_version_email (security definer) checks the caller's live grant, the
// address and the project's cap of 5; turning off always works.

type Result = { ok: true; email: string | null } | { ok: false; error: string; atCap?: boolean };
const json = (body: Result, status = 200) => Response.json(body, { status });

export async function PUT(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/version-email">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json({ ok: false, error: "Invalid request." }, 400);
  if (!(await getSessionUser())) return json({ ok: false, error: "Your session ended. Open the share link again." }, 401);
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const checked = checkVersionEmail(body?.email ?? null);
  if (!checked.ok) return json({ ok: false, error: checked.error }, 400);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_version_email", { p_project_id: projectId, p_email: checked.value ?? "" });
  if (error) {
    if (error.code === VERSION_EMAIL_CAP_CODE) return json({ ok: false, error: VERSION_EMAIL_FULL, atCap: true }, 409);
    if (error.code === "22023") return json({ ok: false, error: VERSION_EMAIL_INVALID }, 400);
    if (error.code === "42501") return json({ ok: false, error: "This link no longer works. Ask the engineer for a new one." }, 403);
    console.error("PUT /api/projects/:id/version-email:", error.code, error.message);
    return json({ ok: false, error: "Couldn't save. Try again." }, 500);
  }
  return json({ ok: true, email: data ?? null });
}
