import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { sortTracks, trackNumber } from "@/lib/project-rules";
import { getReviewStatus } from "@/lib/reviews";
import { shortHash } from "@/lib/review-rules";
import { clientWords, defaultDeliveryVersion, filesEmailMoment, newerThanDelivered, releasedLine } from "@/lib/delivery-rules";
import { formatSize } from "@/lib/delivery-file-rules";
import { FileIcon } from "@/components/file-icon";
import { ButtonLink, Tag } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { ReleaseForm, type ReleaseTrack } from "./release-form";
import { WithdrawDelivery } from "./withdraw-delivery";
import { isClientAccess } from "@/lib/access-rules";
import { getSessionUser } from "@/lib/auth";
import { DeliveryPayment } from "./delivery-payment";
import { CopyLink } from "./copy-link";
import { siteUrl } from "@/lib/site-url";
import { clientDownloads, downloadsBefore, earlierDeliveries, memberWord, type LoggedDownload } from "@/lib/delivery-log-rules";
import { Downloads, EarlierDeliveries, type EarlierDelivery } from "./delivery-log";

export const metadata: Metadata = { title: "Release files" };

// Release files (#103, ADR 0025, mockup B approved by RG 2026-12-05): its own page in the 960 px column, opened from
// Release files (or ● Delivered) in the project header. Without an active delivery it's the release form; with one, the
// delivery (Withdraw…, Release again…), and `?again` shows the form to release again. Studio members only, scoped to the
// user's own workspace like the project page; release_delivery decides who may release either way.
// Require payment is disabled on an Open project (#427; release_delivery refuses it too). Extra files (#358) are on the
// form and in the delivery, after the tracks. A Require payment delivery is marked paid or unpaid here (#94).
// #584 (#541's frames): a Released panel above the record says what the studio does next (tell the client, with the link
// to copy) and holds Downloads (#360 fills it; the files-ready email line joins with #456); after a withdrawal the
// release form opens with a line saying it happened.
// #360 (mockup A): Downloads lists each delivered file with who took it and when (the client's downloads only, not the
// studio's own), Every download one per line; Earlier deliveries, under the delivery or the form, lists the project's
// other deliveries with what ended them and their downloads; the withdrawn line counts the downloads before it.
export default async function DeliveryPage({ params, searchParams }: PageProps<"/projects/[id]/delivery">) {
  const { id } = await params;
  const { again } = await searchParams;
  if (!isUuid(id)) notFound();

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, title, artist, client_access, archived_at, project_studio_notes (client_name), tracks!tracks_project_fkey (id, title, position, created_at, current_version_id, versions!versions_track_id_fkey (id, version_number, name, original_filename, size_bytes, sha256, delivers_for_version_id))",
    )
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.tracks);
  const clientName = project.project_studio_notes[0]?.client_name ?? null;
  const [status, active, extras, me, link, history, logged, members] = await Promise.all([
    getReviewStatus(project.id),
    supabase
      .from("deliveries")
      .select(
        "id, payment, released_at, paid_at, paid_marked_by, delivery_items (id, position, kind, track_id, track_title, version_number, file_name, size_bytes, sha256, approved_version_number)",
      )
      .eq("project_id", project.id)
      .is("withdrawn_at", null)
      .is("replaced_by", null)
      .maybeSingle(),
    supabase
      .from("delivery_files")
      .select("id, file_name, size_bytes, sha256")
      .eq("project_id", project.id)
      .is("removed_at", null)
      .order("created_at")
      .order("file_name"),
    getSessionUser(),
    // The project's live review link (#20: one per project), where the client finds the files.
    supabase.from("share_links").select("id, token, expires_at").eq("project_id", project.id).is("revoked_at", null).maybeSingle(),
    // Every delivery of the project (#360): the latest one for the line after a withdrawal, the rest as Earlier
    // deliveries.
    supabase
      .from("deliveries")
      .select(
        "id, payment, released_at, released_by, paid_at, paid_marked_by, withdrawn_at, withdrawn_by, replaced_by, delivery_items (id, position, kind, track_title, file_name, size_bytes)",
      )
      .eq("project_id", project.id)
      .order("released_at", { ascending: false }),
    // Who downloaded what (#360): every logged download of the project's deliveries, page by page.
    allDownloads(supabase, project.id),
    // Members can download too (to check a file) and are logged; the log is the client's, so theirs are left out.
    supabase.from("workspace_members").select("user_id").eq("workspace_id", workspace.id),
  ]);
  if (active.error) throw active.error;
  if (extras.error) throw extras.error;
  if (link.error) throw link.error;
  if (history.error) throw history.error;
  if (members.error) throw members.error;
  const downloads = clientDownloads(logged, members.data.map((m) => m.user_id));
  const who = (userId: string | null) => memberWord(userId, me?.id);
  const earlier: EarlierDelivery[] = earlierDeliveries(history.data, active.data?.id ?? null).map((d) => ({
    ...d,
    files: d.delivery_items,
    sizeBytes: d.delivery_items.reduce((n, i) => n + i.size_bytes, 0),
  }));
  const earlierLog = <EarlierDeliveries deliveries={earlier} all={history.data} rows={downloads} who={who} />;
  const client = clientWords(clientName);
  const files = extras.data.map((f) => ({ id: f.id, name: f.file_name, size: f.size_bytes, sha256: f.sha256 }));
  const delivery = active.data;
  const statusOf = new Map(status.map((r) => [r.track_id, r]));
  const back = (
    <Link href={`/projects/${project.id}`} className="text-sm text-subtle hover:text-foreground">
      ← {project.title}
    </Link>
  );
  const forClient = [project.artist, clientName && `for ${clientName}`].filter(Boolean).join(" · ");

  if (delivery && again === undefined) {
    // Who Mixdown emails about the files (#456): the addresses opted in on the live link by the release (or by Mark
    // paid, once paid), one per address; one added later gets nothing for this delivery (#593). A grant's address is
    // cleared when its link is revoked; an expired link keeps it but sends nothing, as the email does.
    const moment = filesEmailMoment(delivery);
    const linkLive = link.data && (link.data.expires_at === null || new Date(link.data.expires_at) > new Date());
    const { data: emailRows, error: emailError } = linkLive
      ? await supabase
          .from("project_access")
          .select("notify_email")
          .eq("project_id", project.id)
          .eq("share_link_id", link.data!.id)
          .not("notify_email", "is", null)
          .lte("notify_since", moment.at)
          .order("notify_since")
      : { data: [], error: null };
    if (emailError) throw emailError;
    const addresses = [...new Map((emailRows ?? []).flatMap((r) => (r.notify_email ? [[r.notify_email.toLowerCase(), r.notify_email]] : []))).values()];
    const all = [...delivery.delivery_items].sort((a, b) => a.position - b.position);
    const total = all.reduce((n, i) => n + i.size_bytes, 0);
    // Tracks, then the extra files (#358).
    const items = all.filter((i) => i.kind === "version");
    const extras = all.filter((i) => i.kind === "file");
    // A track with a newer version than the one delivered: release again to send it.
    const newer = items.flatMap((i) => {
      const t = tracks.find((x) => x.id === i.track_id);
      const newest = t?.versions.reduce<{ version_number: number } | null>((a, b) => (a && a.version_number > b.version_number ? a : b), null);
      if (i.version_number === null || i.track_title === null) return [];
      const n = newerThanDelivered({ versionNumber: i.version_number, approvedVersion: i.approved_version_number }, newest ?? null);
      return n === null ? [] : [{ title: i.track_title, newer: n, delivered: i.version_number }];
    });
    return (
      <main className="mx-auto flex w-full max-w-shell flex-col gap-6">
        <div className="flex flex-col gap-1">
          {back}
          <h1 className="text-title font-semibold">Delivery</h1>
          {forClient && <p className="text-sm text-subtle">{forClient}</p>}
        </div>
        <ReleasedPanel
          projectId={project.id}
          client={client}
          heading={clientName ? `Released to ${client.name}` : "Released"}
          locked={delivery.payment === "required" && delivery.paid_at === null}
          url={link.data ? `${siteUrl()}/s/${link.data.token}` : null}
          downloads={
            <Downloads
              files={delivery.delivery_items}
              rows={downloads.filter((r) => r.delivery_id === delivery.id)}
            />
          }
          addresses={addresses}
          paid={moment.paid}
          archived={project.archived_at !== null}
        />
        <section aria-label="Delivery" className="flex flex-col rounded-card border border-line bg-surface p-5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <Tag tone="success">Released</Tag>
            <span>
              <LocalDate iso={delivery.released_at} format="dayTime" /> ·{" "}
              {delivery.payment === "free" ? "Free download" : "Require payment"} · {items.length}{" "}
              {items.length === 1 ? "track" : "tracks"}
              {extras.length > 0 && ` and ${extras.length} extra ${extras.length === 1 ? "file" : "files"}`}, {formatSize(total)}
            </span>
          </p>
          {delivery.payment === "required" && (
            <DeliveryPayment
              deliveryId={delivery.id}
              projectTitle={project.title}
              client={clientName}
              paid={
                delivery.paid_at
                  ? {
                      at: delivery.paid_at,
                      byMe: delivery.paid_marked_by === me?.id,
                      // Carried over from the delivery this release replaced (#94): paid before it was released.
                      carried: Date.parse(delivery.paid_at) < Date.parse(delivery.released_at),
                    }
                  : null
              }
            />
          )}
          {newer.map((n) => (
            <p key={n.title} className="mt-3 border-l-2 border-accent-line pl-3 text-sm text-muted">
              {n.title} has a newer version (v{n.newer}) than the one delivered (v{n.delivered}). Release again to send it.
            </p>
          ))}
          <ol className="mt-3 flex flex-col">
            {items.map((i, n) => (
              <li key={i.position} className="flex items-center gap-4 border-t border-line py-3">
                <span className="w-6 shrink-0 font-mono text-sm text-subtle">{trackNumber(n)}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span>{i.track_title}</span>
                  <span className="truncate font-mono text-xs text-subtle">
                    {i.file_name}
                    {i.approved_version_number === null
                      ? " · not approved"
                      : i.approved_version_number !== i.version_number && ` · stands for approved v${i.approved_version_number}`}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-xs text-subtle max-sm:hidden" title={i.sha256 ?? undefined}>
                  {i.sha256 ? `sha ${shortHash(i.sha256)}` : "no hash"}
                </span>
              </li>
            ))}
            {extras.map((i) => (
              <li key={i.position} className="flex items-center gap-4 border-t border-line py-3" data-testid="delivered-extra">
                <span className="flex w-6 shrink-0 text-subtle">
                  <FileIcon />
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-sm" title={i.file_name}>
                  {i.file_name}
                </span>
                <span className="shrink-0 font-mono text-xs text-subtle">{formatSize(i.size_bytes)}</span>
                <span className="shrink-0 font-mono text-xs text-subtle max-sm:hidden" title={i.sha256 ?? undefined}>
                  {i.sha256 ? `sha ${shortHash(i.sha256)}` : "no hash"}
                </span>
              </li>
            ))}
          </ol>
          <p className="border-t border-line pt-3 text-xs text-subtle">
            Withdrawing ends this delivery. Files already downloaded stay with whoever took them; the record keeps both
            events.
          </p>
          <div className="mt-4 flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <WithdrawDelivery deliveryId={delivery.id} projectTitle={project.title} />
            <div className="flex gap-2 max-sm:flex-col">
              <ButtonLink href={`/projects/${project.id}`}>Done</ButtonLink>
              <ButtonLink href={`/projects/${project.id}/delivery?again`}>Release again…</ButtonLink>
            </div>
          </div>
        </section>
        {earlierLog}
      </main>
    );
  }

  const releaseTracks: ReleaseTrack[] = tracks.flatMap((t, i) => {
    const s = statusOf.get(t.id);
    const approvedVersion = s?.approved_version_number ?? null;
    const picked = defaultDeliveryVersion(t.versions, t.current_version_id, approvedVersion);
    if (!picked) return [];
    const current = t.versions.find((v) => v.id === t.current_version_id);
    return [
      {
        id: t.id,
        number: trackNumber(i),
        title: t.title,
        versions: [...t.versions].sort((a, b) => b.version_number - a.version_number),
        defaultId: picked.id,
        approval: {
          approvedVersion,
          // project_review_status names the approver of the current version only.
          approvedBy: current && current.version_number === approvedVersion ? (s?.approved_by ?? null) : null,
          changesBy: s?.requested_by ?? [],
        },
      },
    ];
  });
  // After a withdrawal (#584): who withdrew it, named as the project page names members (profiles RLS: own row only).
  const latest = history.data[0];
  const withdrawn =
    !latest?.withdrawn_at
      ? null
      : {
          at: latest.withdrawn_at,
          by: who(latest.withdrawn_by),
          downloads: downloads.filter((r) => r.delivery_id === latest.id).length,
        };
  const approvedCount = releaseTracks.filter((t) => t.approval.approvedVersion !== null).length;

  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-6">
      <div className="flex flex-col gap-1">
        {back}
        <h1 className="text-title font-semibold">{delivery ? "Release again" : "Release files"}</h1>
        <p className="text-sm text-subtle">
          {[forClient, "what they can download from the review link once you release"].filter(Boolean).join(" · ")}.{" "}
          {releaseTracks.length > 0 && `${approvedCount} of ${releaseTracks.length} ${releaseTracks.length === 1 ? "track is" : "tracks are"} approved.`}
        </p>
        {!delivery && withdrawn && (
          <p className="mt-1.5 border-l-2 border-line-strong pl-3 text-sm text-muted" data-testid="withdrawn-delivery">
            Withdrawn <LocalDate iso={withdrawn.at} format="dayTime" /> by {withdrawn.by}. {client.Name} can&apos;t download
            the files any more; {downloadsBefore(withdrawn.downloads)} Release again below when you&apos;re
            ready.
          </p>
        )}
      </div>
      {releaseTracks.length === 0 ? (
        <section aria-label="Tracks" className="flex flex-col gap-1 rounded-card border border-dashed border-line-strong p-4">
          <h2 className="font-medium">Nothing to release yet</h2>
          <p className="text-sm text-subtle">Upload a mix first.</p>
        </section>
      ) : (
        <ReleaseForm
          projectId={project.id}
          tracks={releaseTracks}
          clientName={clientName}
          replaces={delivery !== null}
          cancelHref={delivery ? `/projects/${project.id}/delivery` : `/projects/${project.id}`}
          access={isClientAccess(project.client_access) ? project.client_access : "listen"}
          files={files}
        />
      )}
      {earlierLog}
    </main>
  );
}

/**
 * Released to J.M. (#584, #541 frame): where the files are and what the studio does next: who Mixdown emails about
 * them (#456, mockup 456-released), else to tell the client, with the link and Copy link; without a live link, Share
 * makes one. Downloads (#360) is the client's downloads of this delivery, by file.
 */
function ReleasedPanel({
  projectId,
  client,
  heading,
  locked,
  url,
  downloads,
  addresses,
  paid,
  archived,
}: {
  projectId: string;
  client: ReturnType<typeof clientWords>;
  heading: string;
  locked: boolean;
  url: string | null;
  downloads: ReactNode;
  /** The addresses opted in on the live link by the email's moment, one per address (#456, #593). */
  addresses: string[];
  /** The email went (or goes) at Mark paid, not at release (#593). */
  paid: boolean;
  /** An archived project's files emails are dropped (#593). */
  archived: boolean;
}) {
  const line = releasedLine(client, locked, addresses, paid, archived);
  return (
    <section aria-label="Released" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
      <h2 className="flex items-center gap-2 text-heading font-semibold">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
        {heading}
      </h2>
      {url ? (
        <>
          <p className="text-sm text-muted" data-testid="released-line">
            {line.before}
            {line.masked.map((m, i) => (
              <span key={i}>
                {i > 0 && ", "}
                <span className="whitespace-nowrap font-mono">{m}</span>
              </span>
            ))}
            {line.after}
          </p>
          {/* Mark as paid is the view's one primary while it's locked (#94). */}
          <CopyLink url={url} primary={!locked} />
        </>
      ) : (
        <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-start">
          <p className="text-sm text-muted">
            {client.Name} can&apos;t reach the files yet: the project has no live review link. Share it to make one.
          </p>
          <ButtonLink href={`/projects/${projectId}?share`}>Share…</ButtonLink>
        </div>
      )}
      {downloads}
    </section>
  );
}

/** Rows per read: PostgREST returns at most max_rows (1000, supabase/config.toml) without saying it cut the list. */
const PAGE = 1000;

/**
 * Every delivery_downloads row of a project, read PAGE rows at a time until a short page, so a busy project's counts
 * aren't cut at the API's row cap (#360 review). Ordered by time then id, so pages don't overlap.
 */
async function allDownloads(supabase: Awaited<ReturnType<typeof createClient>>, projectId: string) {
  const rows: LoggedDownload[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("delivery_downloads")
      .select("item_id, delivery_id, user_id, display_name, downloaded_at, zip_id")
      .eq("project_id", projectId)
      .order("downloaded_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
