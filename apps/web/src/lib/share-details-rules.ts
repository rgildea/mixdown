import type { ShareDetails, VersionEmailRow } from "@/app/projects/[id]/share-panel";
import { isClientAccess } from "./access-rules";

// What the Share dialog shows, worked out from rows already read, for the project page and the Projects page's row menu
// (#615). The reads are in project-dialogs.ts. Pure, so unit/share-details-rules.spec.ts covers every case.

/**
 * Clients' new-version email addresses (#262), one line per address: a client who opted in on two devices holds it on
 * two grants. Rows come oldest first, so it keeps the first date. Remove clears it on both.
 */
export function versionEmailList(
  rows: { user_id: string; notify_email: string | null; notify_since: string | null }[],
): VersionEmailRow[] {
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    if (!r.notify_email || !r.notify_since || seen.has(r.notify_email.toLowerCase())) return [];
    seen.add(r.notify_email.toLowerCase());
    return [{ userId: r.user_id, email: r.notify_email, since: r.notify_since }];
  });
}

/** The Share dialog's details from the project, its link and its active delivery. */
export function shareDetails({
  project,
  clientName,
  link: { link, closed, revokedAt, versionEmails },
  delivery,
  baseUrl,
}: {
  project: { id: string; title: string; client_access: string; payment_required: boolean; first_shared_at: string | null };
  clientName: string | null;
  /** What `getProjectLink` returns: the active link or null, and when the last one was revoked. */
  link: {
    link: {
      id: string;
      token: string;
      client_message: string | null;
      clients_can_comment: boolean;
      expires_at: string | null;
      password_set_at: string | null;
    } | null;
    closed: boolean;
    revokedAt: string | null;
    versionEmails: VersionEmailRow[];
  };
  delivery: { payment: string; paid_at: string | null } | null;
  /**
   * `siteUrl()`: built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
   * On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection: send clients links
   * copied on production.
   */
  baseUrl: string;
}): ShareDetails {
  return {
    projectId: project.id,
    projectTitle: project.title,
    clientName,
    url: link ? `${baseUrl}/s/${link.token}` : null,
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
