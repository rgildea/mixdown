import type { User } from "@supabase/supabase-js";
import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { ReviewMessagePage } from "@/components/review-header";
import { getSessionUser, isEngineer } from "@/lib/auth";
import { captchaKey } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { SHARE_TOKEN } from "@/lib/share-token";
import { TermsNote } from "@/components/terms-note";
import { LocalDate } from "@/components/local-date";
import { clientFiles, filesCount } from "@/lib/delivery-rules";
import { isClosed, lastOpenMoment } from "@/lib/link-rules";
import { getMyComments } from "@/lib/comments";
import { getReviewStatus } from "@/lib/reviews";
import { landingHeading, newMixes } from "@/lib/new-mix-rules";
import { sortTracks } from "@/lib/project-rules";
import { ClientSignIn } from "./client-sign-in";
import { OpenButton } from "./open-button";

// Link previews should say nothing about the project (the page doesn't know it until redeemed anyway). "Mixes" fits a
// single and an album without naming either (#20).
export const metadata: Metadata = { title: "Mixes have been shared with you · Mixdown", robots: { index: false } };

// The link pages' header (#83): an engineer's own header, else the mark alone.
function Shell({ children }: { children: React.ReactNode }) {
  return <ReviewMessagePage className="gap-6">{children}</ReviewMessagePage>;
}

/**
 * A live link's landing for a client: `children` down to the main button, then, for anyone without an account, the way to
 * sign in to one (#434, ADR 0034 point 9).
 */
function LiveLanding({ user, terms, children }: { user: User | null; terms?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Shell>
      <ClientSignIn canSignIn={!user?.email} captchaKey={captchaKey()} terms={terms}>
        {children}
      </ClientSignIn>
    </Shell>
  );
}

/**
 * What the landing page may say about a link before it is redeemed (#80, #380, #608): live, closed (its date passed,
 * with that date) or gone (unknown or revoked, alike), a live link's studio name (null when the studio has none) and,
 * only for a live link without a password, the project's title and artist (#701 C1, ADR 0004 amended). The functions
 * are open to anon: the token is the secret. None has side effects.
 */
type Landing =
  | { state: "live"; closesAt: string | null }
  | { state: "password"; closesAt: string | null }
  | { state: "closed"; closesAt: string }
  | { state: "gone" };
type SharedProject = { title: string; artist: string | null };
async function linkLanding(
  token: string,
  signedIn: boolean,
): Promise<{ landing: Landing; studio: string | null; project: SharedProject | null }> {
  const supabase = await createClient();
  const [link, studio, shared] = await Promise.all([
    supabase.rpc("share_link_state", { link_token: token }).maybeSingle(),
    supabase.rpc("share_link_studio_name", { link_token: token }),
    supabase.rpc("share_link_project", { link_token: token }).maybeSingle(),
  ]);
  if (link.error) console.error("share_link_state:", link.error.code, link.error.message);
  if (studio.error) console.error("share_link_studio_name:", studio.error.code, studio.error.message);
  if (shared.error) console.error("share_link_project:", shared.error.code, shared.error.message);
  const project = shared.data ?? null;
  // A failed check offers Listen as before: the tap still refuses a dead link, so failing open only costs a tap.
  const closesAt = link.data?.expires_at ?? null;
  const landing: Landing = link.error
    ? { state: "live", closesAt: null }
    : !link.data
      ? { state: "gone" }
      : link.data.state === "closed" && closesAt
        ? { state: "closed", closesAt }
        : link.data.state === "password"
          ? { state: "password", closesAt }
          : { state: "live", closesAt };
  // A password link (#428, ADR 0028 point 11): a visitor whose own grant on it is live (they typed the current one in
  // this browser) gets Listen with no field. Anyone else, a cookie-less preview included, sees the field.
  if (landing.state === "password" && signedIn) {
    const { data: granted, error } = await supabase.rpc("share_link_granted_project", { link_token: token });
    if (error) console.error("share_link_granted_project:", error.code, error.message);
    if (granted) return { landing: { state: "live", closesAt }, studio: studio.data ?? null, project };
  }
  return { landing, studio: studio.data ?? null, project };
}

// The link's closing date has passed (#608, flow review #538 C5). No studio name: share_link_studio_name says nothing
// about a closed link. The day is the last one it was open, in the visitor's time zone.
function ClosedLink({ closesAt }: { closesAt: string }) {
  return (
    <Shell>
      <h1 className="text-title font-semibold text-balance">
        This link closed on <LocalDate iso={lastOpenMoment(closesAt)} format="day" />
      </h1>
      <p className="text-muted">The studio set it to close then. Ask them to reopen it if you still need it.</p>
    </Shell>
  );
}

// A revoked or unknown link says so on load, with nothing to tap (#380): the words the Listen tap used to show.
function InactiveLink() {
  return (
    <Shell>
      <h1 className="text-title font-semibold text-balance">This link is no longer active</h1>
      <p className="text-muted">Ask for a new one.</p>
    </Shell>
  );
}

// "Northside Studio shared mixes with you" (#80, 80-landing); the generic line when the studio has no name. Under it
// the project's title and artist (#701 C1), for a live link without a password only (share_link_project).
function SharedHeading({ studio, project }: { studio: string | null; project: SharedProject | null }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="break-words text-title font-semibold text-balance">
        {studio ? `${studio} shared mixes with you` : "Mixes have been shared with you"}
      </h1>
      {project && (
        <p className="break-words text-balance" data-testid="shared-project">
          <span className="font-medium">{project.title}</span>
          {project.artist && <span className="text-muted"> · {project.artist}</span>}
        </p>
      )}
    </div>
  );
}

/**
 * A returning visitor: only one whose own session already holds a live grant on the link's project
 * (share_link_granted_project); then the title and delivery read through RLS as that visitor. Anyone else, a cookie-less
 * link preview included, gets null and the first-visit landing. The grant exists, so Open goes straight to the review
 * page (no redeem). Released files lead (#583, flow review #541 finding 9): "Your files for <project> are ready";
 * then the tracks with a new mix for them (#927), and Open goes to the first; otherwise "Welcome back to <project>" (#619,
 * flow review #538 finding 7, ADR 0028 point 11).
 */
async function ReturningLanding({
  token,
  user,
  studio,
  closesAt,
}: {
  token: string;
  user: User;
  studio: string | null;
  closesAt: string | null;
}) {
  const supabase = await createClient();
  const { data: projectId, error } = await supabase.rpc("share_link_granted_project", { link_token: token });
  if (error) console.error("share_link_granted_project:", error.code, error.message);
  if (!projectId) return null;
  const [project, delivery] = await Promise.all([
    supabase
      .from("projects")
      .select("title, tracks!tracks_project_fkey (id, title, position, created_at)")
      .eq("id", projectId)
      .maybeSingle(),
    supabase.rpc("client_delivery", { p_project_id: projectId }),
  ]);
  if (project.error || !project.data) return null;
  if (delivery.error) console.error("client_delivery:", delivery.error.code, delivery.error.message);
  const files = delivery.error ? null : clientFiles(delivery.data);
  if (files && (files.state === "released" || files.state === "locked")) {
    const locked = files.state === "locked";
    return (
      <LiveLanding user={user} terms={<TermsNote action="listening" />}>
        <h1 className="break-words text-title font-semibold text-balance">
          Your files for {project.data.title} are ready{locked && " once paid"}
        </h1>
        <p className="text-muted">
          {studio ?? "The studio"} released {filesCount(files.files)} on <LocalDate iso={files.releasedAt} format="day" />.
          {locked && " They unlock as soon as the studio marks your payment as received."}
        </p>
        <ButtonLink href={`/review/${projectId}`} variant="primary" size="lg">
          Open your files
        </ButtonLink>
      </LiveLanding>
    );
  }
  // Read only once no files lead the page (#927).
  const [status, mine, link] = await Promise.all([
    getReviewStatus(projectId),
    getMyComments(projectId, user.id),
    supabase.rpc("review_link_settings", { p_project_id: projectId }).maybeSingle(),
  ]);
  if (link.error) throw link.error;
  const from = studio ? `From ${studio}` : null;
  // A link with comments and reviews off (#639) only listens: nothing waits for them.
  const waiting = link.data?.clients_can_comment === false ? [] : newMixes(sortTracks(project.data.tracks), status, mine);
  const answered = waiting.reduce((n, m) => n + m.answered.length, 0);
  return (
    <LiveLanding user={user}>
      <h1 className="break-words text-title font-semibold text-balance">
        {waiting.length > 0 ? landingHeading(waiting) : `Welcome back to ${project.data.title}`}
      </h1>
      {(waiting.length > 0 || from || closesAt) && (
        <p className="text-muted">
          {waiting.length > 0 && (
            <>
              <span className="font-medium text-foreground">{project.data.title}</span>
              {(from || closesAt) && " · "}
            </>
          )}
          {from}
          {from && closesAt && " · "}
          {closesAt && (
            <>
              {from ? "open" : "Open"} until <LocalDate iso={lastOpenMoment(closesAt)} format="day" />
            </>
          )}
          {answered > 0 && (
            <span className="block">
              {studio ? "They" : "The studio"} also replied to your {answered === 1 ? "comment" : "comments"}.
            </span>
          )}
        </p>
      )}
      <ButtonLink href={`/review/${projectId}${waiting.length > 0 ? `?track=${waiting[0].trackId}` : ""}`} variant="primary" size="lg">
        Open
      </ButtonLink>
    </LiveLanding>
  );
}

export default async function SharePage({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  if (!SHARE_TOKEN.test(token)) {
    return (
      <Shell>
        <h1 className="text-title font-semibold text-balance">This link isn&apos;t valid</h1>
        <p className="text-muted">Check that you copied the whole link, or ask for a new one.</p>
      </Shell>
    );
  }

  // No side effects on load, for anyone: link previews and cross-site requests can't sign anyone in
  // or redeem anything. Visitors click Listen (returning clients can bookmark /review/... instead).
  // The page only READS who is visiting, to pick the copy. Previews carry no cookies: generic copy.
  const user = await getSessionUser();
  const supabase = await createClient();

  if (user && (await isEngineer())) {
    // RLS lets studio members (and only them) read their projects' links, so a row means "your own link".
    const { data: own, error } = await supabase
      .from("share_links")
      .select("project_id, revoked_at, expires_at, password_set_at, projects (project_studio_notes (client_name))")
      .eq("token", token)
      .maybeSingle();
    if (error) console.error("share page own-link check:", error.code, error.message);

    if (own) {
      const closed = !own.revoked_at && isClosed(own.expires_at, new Date());
      const client = own.projects?.project_studio_notes[0]?.client_name ?? "Your client";
      return (
        <Shell>
          <h1 className="text-title font-semibold text-balance">This is your share link</h1>
          <p className="text-muted">
            {own.revoked_at ? (
              "You revoked it, so your client now sees \"This link is no longer active\"."
            ) : closed && own.expires_at ? (
              <>
                It closed on <LocalDate iso={lastOpenMoment(own.expires_at)} format="day" />, so your client now sees
                &ldquo;This link closed&rdquo;. Change or clear the date in Share to reopen it.
              </>
            ) : (
              // What the client gets is the landing with a Listen button, not this page (#538 finding 9).
              // The project's title shows there only without a password (#701 C1).
              `${client} first sees a short page with your studio name${own.password_set_at ? "" : ", the project"} and a Listen button, then the review page.`
            )}
          </p>
          {!own.revoked_at && !closed && <OpenButton token={token} label="Preview as client" captchaKey={captchaKey()} />}
          <ButtonLink href={`/projects/${own.project_id}`} variant="link">
            Back to project
          </ButtonLink>
        </Shell>
      );
    }

    const { landing, studio, project } = await linkLanding(token, true);
    if (landing.state === "closed") return <ClosedLink closesAt={landing.closesAt} />;
    if (landing.state === "gone") return <InactiveLink />;
    const returning = await ReturningLanding({ token, user, studio, closesAt: landing.closesAt });
    if (returning) return returning;
    return (
      <Shell>
        <SharedHeading studio={studio} project={project} />
        <p className="text-muted">
          {landing.state === "password" && "They added a password. Type the one they gave you. "}
          Signed in as <span className="font-medium text-foreground">{user.email ?? "your account"}</span>. The mixes will be added to
          this account.
        </p>
        <OpenButton token={token} password={landing.state === "password"} studio={studio} captchaKey={captchaKey()} />
        <TermsNote action="listening" />
      </Shell>
    );
  }

  const { landing, studio, project } = await linkLanding(token, Boolean(user));
  if (landing.state === "closed") return <ClosedLink closesAt={landing.closesAt} />;
  if (landing.state === "gone") return <InactiveLink />;
  // A returning client (a session with a live grant): welcome back, or the files are out (#583, #619).
  const returning = user ? await ReturningLanding({ token, user, studio, closesAt: landing.closesAt }) : null;
  if (returning) return returning;
  return (
    <LiveLanding user={user} terms={<TermsNote action="listening" />}>
      <SharedHeading studio={studio} project={project} />
      <p className="text-muted">
        {landing.state === "password" && "They added a password. Type the one they gave you. "}
        {user?.email ? (
          <>
            Signed in as <span className="font-medium break-words text-foreground">{user.email}</span>.
          </>
        ) : (
          landing.state !== "password" && "No account needed. Listen in your browser."
        )}
      </p>
      <OpenButton token={token} password={landing.state === "password"} studio={studio} captchaKey={captchaKey()} />
    </LiveLanding>
  );
}
