import "server-only";
import type { DeleteCounts } from "@/app/projects/[id]/delete-project";
import type { ShareDetails } from "@/app/projects/[id]/share-panel";
import { isClientAccess } from "@/lib/access-rules";
import { isClosed } from "@/lib/link-rules";
import { sortTracks } from "@/lib/project-rules";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

// What the project's Share and Delete dialogs show, for the two pages that open them: the project page, and the
// Projects page from a row's ⋯ menu (#615). Studio members only (RLS); the callers scope to the user's own workspace.

/** The project's active share link, if any (#20: one per project), or when its last one was revoked. */
export async function getProjectLink(projectId: string) {
  const supabase = await createClient();
  const { data: link, error: linkError } = await supabase
    .from("share_links")
    .select("id, token, created_at, client_message, clients_can_comment, expires_at, password_set_at, share_link_opens (last_opened_at)")
    .eq("project_id", projectId)
    .is("revoked_at", null)
    .maybeSingle();
  if (linkError) throw linkError;
  // With no live link, when the last one was revoked: the Share dialog says so above Create link (#619).
  const { data: lastRevoked, error: revokedError } = link
    ? { data: null, error: null }
    : await supabase
        .from("share_links")
        .select("revoked_at")
        .eq("project_id", projectId)
        .not("revoked_at", "is", null)
        .order("revoked_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  if (revokedError) throw revokedError;
  // Clients' new-version email addresses on the live link (#262); revoking it clears them, so only it can hold any.
  const { data: emailRows, error: emailError } = link
    ? await supabase
        .from("project_access")
        .select("user_id, notify_email, notify_since")
        .eq("project_id", projectId)
        .eq("share_link_id", link.id)
        .not("notify_email", "is", null)
        .order("notify_since")
    : { data: [], error: null };
  if (emailError) throw emailError;
  // One line per address: a client who opted in on two devices holds it on two grants (oldest first, so it keeps the
  // first date). Remove clears it on both.
  const seen = new Set<string>();
  const versionEmails = (emailRows ?? []).flatMap((r) => {
    if (!r.notify_email || !r.notify_since || seen.has(r.notify_email.toLowerCase())) return [];
    seen.add(r.notify_email.toLowerCase());
    return [{ userId: r.user_id, email: r.notify_email, since: r.notify_since }];
  });
  return {
    link,
    closed: isClosed(link?.expires_at ?? null, new Date()),
    revokedAt: lastRevoked?.revoked_at ?? null,
    versionEmails,
  };
}

/** The Share dialog's details from rows already read: the project, its link and its active delivery. */
export function shareDetails({
  project,
  clientName,
  link: { link, closed, revokedAt, versionEmails },
  delivery,
}: {
  project: { id: string; title: string; client_access: string; payment_required: boolean; first_shared_at: string | null };
  clientName: string | null;
  link: Awaited<ReturnType<typeof getProjectLink>>;
  delivery: { payment: string; paid_at: string | null } | null;
}): ShareDetails {
  return {
    projectId: project.id,
    projectTitle: project.title,
    clientName,
    // Built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
    // On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection:
    // send clients links copied on production.
    url: link ? `${siteUrl()}/s/${link.token}` : null,
    linkId: link?.id ?? null,
    message: link?.client_message ?? null,
    clientsCanComment: link?.clients_can_comment ?? true,
    // The closing date (#608): a passed one means the link is closed, as the database decides it.
    closesAt: link?.expires_at ?? null,
    passwordOn: Boolean(link?.password_set_at),
    closed,
    revokedAt,
    filesReleased: delivery !== null,
    versionEmails,
    // What clients get before release (#427): asked on the first share, editable on the live link.
    access: {
      paid: project.first_shared_at ? project.payment_required : null,
      access: isClientAccess(project.client_access) ? project.client_access : "listen",
    },
    unpaidDelivery: delivery?.payment === "required" && delivery.paid_at === null,
  };
}

/** The Share dialog's details for a row of the Projects page (#615), or null when the workspace has no such project. */
export async function getShareDetails(workspaceId: string, projectId: string): Promise<ShareDetails | null> {
  const supabase = await createClient();
  const [project, link] = await Promise.all([
    supabase
      .from("projects")
      .select(
        `id, title, client_access, payment_required, first_shared_at, project_studio_notes (client_name),
         deliveries!deliveries_project_id_fkey (payment, paid_at)`,
      )
      .eq("id", projectId)
      .eq("workspace_id", workspaceId)
      .is("deliveries.withdrawn_at", null)
      .is("deliveries.replaced_by", null)
      .maybeSingle(),
    getProjectLink(projectId),
  ]);
  if (project.error) throw project.error;
  if (!project.data) return null;
  return shareDetails({
    project: project.data,
    clientName: project.data.project_studio_notes[0]?.client_name ?? null,
    link,
    delivery: project.data.deliveries[0] ?? null,
  });
}

/** What Delete project… shows for a row of the Projects page (#615), or null when the workspace has no such project. */
export async function getDeleteDetails(workspaceId: string, projectId: string): Promise<(DeleteCounts & { projectId: string; title: string }) | null> {
  const { data, error } = await (await createClient())
    .from("projects")
    .select(
      `id, title, share_links!share_links_project_id_fkey (id), deliveries!deliveries_project_id_fkey (id),
       tracks!tracks_project_fkey (title, position, created_at, versions!versions_track_id_fkey (count), comments!comments_track_id_fkey (count))`,
    )
    .eq("id", projectId)
    .eq("workspace_id", workspaceId)
    .is("share_links.revoked_at", null)
    .is("deliveries.withdrawn_at", null)
    .is("deliveries.replaced_by", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    projectId: data.id,
    title: data.title,
    deliveryId: data.deliveries[0]?.id ?? null,
    trackTitles: sortTracks(data.tracks).map((t) => t.title),
    versionCount: data.tracks.reduce((n, t) => n + (t.versions[0]?.count ?? 0), 0),
    commentCount: data.tracks.reduce((n, t) => n + (t.comments[0]?.count ?? 0), 0),
    activeLinkCount: data.share_links.length,
  };
}
