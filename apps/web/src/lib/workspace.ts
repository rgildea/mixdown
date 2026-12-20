import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { TERMS_VERSION } from "@/lib/terms";

/** `name` is the studio name clients see (#80), null until the owner sets it. `role` is the user's own: only an owner may name the studio (ADR 0012). */
export type Workspace = { id: string; name: string | null; role: string };

/**
 * The current user's workspace, for every studio page (and the actions that read it): also the beta Terms gate (ADR 0032, #734). An
 * engineer who hasn't accepted the current Terms version is sent to /welcome, so no studio page renders before they do.
 */
export const getCurrentWorkspace = cache(async (): Promise<Workspace> => {
  const [workspace, terms] = await Promise.all([getOwnWorkspace(), getTermsState()]);
  if (terms !== "current") redirect("/welcome");
  return workspace;
});

/**
 * Has the current engineer accepted the current Terms version (`current`), only an older one (`older`: the Terms
 * changed since), or none yet (`none`: their first sign-in)? Their own rows only (RLS). Cached per request.
 */
export const getTermsState = cache(async (): Promise<"current" | "older" | "none"> => {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("terms_acceptances").select("version").eq("user_id", user.id);
  if (error) throw error;
  if (data.some((row) => row.version === TERMS_VERSION)) return "current";
  return data.length > 0 ? "older" : "none";
});

/**
 * The current user's workspace without the Terms gate: only for /welcome, which saves the studio name before the
 * Terms are accepted. v1 assumes one per user: the personal workspace created by the on_auth_user_created trigger
 * (ADR 0004). A switcher for multiple workspaces is on the Later list.
 */
export const getOwnWorkspace = cache(async (): Promise<Workspace> => {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workspace_members")
    .select("role, workspace:workspaces (id, name)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data?.workspace) notFound(); // e.g. a client account without a studio: 404, not a 500
  return { ...data.workspace, role: data.role };
});

/**
 * The studio name of a project, for its review page (#80): a member, or a guest whose link is live. Null when the
 * studio has no name or the caller can't see the project. Cached per request, for the page and its metadata.
 */
export const getProjectStudioName = cache(async (projectId: string): Promise<string | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_studio_name", { p_project_id: projectId });
  if (error) {
    // The name is a nicety: a failed read shows no studio line rather than an error page.
    console.error("project_studio_name:", error.code, error.message);
    return null;
  }
  return data ?? null;
});

/**
 * A project's title, for the browser tab (#686): whoever RLS lets read the project, else null (the page itself then
 * 404s). Cached per request, for the metadata. Client pages use it as is; studio pages use getStudioProjectTitle.
 */
export const getProjectTitle = cache(async (projectId: string, workspaceId?: string): Promise<string | null> => {
  if (!isUuid(projectId)) return null;
  const supabase = await createClient();
  let query = supabase.from("projects").select("title").eq("id", projectId);
  if (workspaceId) query = query.eq("workspace_id", workspaceId);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data?.title ?? null;
});

/**
 * The title of a project in the user's own studio, for a studio page's tab: scoped like the page, so a guest of
 * someone else's project gets no title on the 404 it sees there.
 */
export async function getStudioProjectTitle(projectId: string): Promise<string | null> {
  return getProjectTitle(projectId, (await getCurrentWorkspace()).id);
}
