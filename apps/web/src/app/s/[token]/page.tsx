import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { ReviewMessagePage } from "@/components/review-header";
import { getSessionUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { SHARE_TOKEN } from "@/lib/share-token";
import { TermsNote } from "@/components/terms-note";
import { LocalDate } from "@/components/local-date";
import { clientFiles, filesCount } from "@/lib/delivery-rules";
import { isClosed, lastOpenMoment } from "@/lib/link-rules";
import { OpenButton } from "./open-button";

// Link previews should say nothing about the project (the page doesn't know it until redeemed anyway). "Mixes" fits a
// single and an album without naming either (#20).
export const metadata: Metadata = { title: "Mixes have been shared with you · Mixdown", robots: { index: false } };

// The link pages' header (#83): an engineer's own header, else the mark alone.
function Shell({ children }: { children: React.ReactNode }) {
  return <ReviewMessagePage className="gap-6">{children}</ReviewMessagePage>;
}

/**
 * What the landing page may say about a link before it is redeemed (#80, #380, #608): live, closed (its date passed,
 * with that date) or gone (unknown or revoked, alike), and a live link's studio name (null when the studio has none).
 * Both functions are open to anon: the token is the secret. Neither has side effects.
 */
type Landing = { state: "live" } | { state: "password" } | { state: "closed"; closesAt: string } | { state: "gone" };
async function linkLanding(token: string, signedIn: boolean): Promise<{ landing: Landing; studio: string | null }> {
  const supabase = await createClient();
  const [link, studio] = await Promise.all([
    supabase.rpc("share_link_state", { link_token: token }).maybeSingle(),
    supabase.rpc("share_link_studio_name", { link_token: token }),
  ]);
  if (link.error) console.error("share_link_state:", link.error.code, link.error.message);
  if (studio.error) console.error("share_link_studio_name:", studio.error.code, studio.error.message);
  // A failed check offers Listen as before: the tap still refuses a dead link, so failing open only costs a tap.
  const landing: Landing = link.error
    ? { state: "live" }
    : !link.data
      ? { state: "gone" }
      : link.data.state === "closed" && link.data.expires_at
        ? { state: "closed", closesAt: link.data.expires_at }
        : link.data.state === "password"
          ? { state: "password" }
          : { state: "live" };
  // A password link (#428, ADR 0028 point 11): a visitor whose own grant on it is live (they typed the current one in
  // this browser) gets Listen with no field. Anyone else, a cookie-less preview included, sees the field.
  if (landing.state === "password" && signedIn) {
    const { data: granted, error } = await supabase.rpc("share_link_granted_project", { link_token: token });
    if (error) console.error("share_link_granted_project:", error.code, error.message);
    if (granted) return { landing: { state: "live" }, studio: studio.data ?? null };
  }
  return { landing, studio: studio.data ?? null };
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
      <h1 className="text-title font-semibold">This link is no longer active</h1>
      <p className="text-muted">Ask for a new one.</p>
    </Shell>
  );
}

// "Northside Studio shared mixes with you" (#80, 80-landing); the generic line when the studio has no name.
function SharedHeading({ studio }: { studio: string | null }) {
  return (
    <h1 className="break-words text-title font-semibold">
      {studio ? `${studio} shared mixes with you` : "Mixes have been shared with you"}
    </h1>
  );
}

/**
 * "Your files for <project> are ready" (#583, flow review #541, finding 9): only for a visitor whose own session already
 * holds a live grant on the link's project (share_link_granted_project), then the title and delivery read through RLS as
 * that visitor. Anyone else, a cookie-less link preview included, gets null and today's generic landing; so does a
 * withdrawn delivery, or none yet. The grant exists, so Open goes straight to the review page (no redeem).
 */
async function ReleasedLanding({ token, studio }: { token: string; studio: string | null }) {
  const supabase = await createClient();
  const { data: projectId, error } = await supabase.rpc("share_link_granted_project", { link_token: token });
  if (error) console.error("share_link_granted_project:", error.code, error.message);
  if (!projectId) return null;
  const [project, delivery] = await Promise.all([
    supabase.from("projects").select("title").eq("id", projectId).maybeSingle(),
    supabase.rpc("client_delivery", { p_project_id: projectId }),
  ]);
  if (project.error || delivery.error || !project.data) return null;
  const files = clientFiles(delivery.data);
  if (files.state !== "released" && files.state !== "locked") return null;
  const locked = files.state === "locked";
  return (
    <Shell>
      <h1 className="break-words text-title font-semibold">
        Your files for {project.data.title} are ready{locked && " once paid"}
      </h1>
      <p className="text-muted">
        {studio ?? "The studio"} released {filesCount(files.files)} on <LocalDate iso={files.releasedAt} format="day" />.
        {locked && " They unlock as soon as the studio marks your payment as received."}
      </p>
      <ButtonLink href={`/review/${projectId}`} variant="primary" size="lg">
        Open your files
      </ButtonLink>
      <TermsNote action="listening" />
    </Shell>
  );
}

export default async function SharePage({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  if (!SHARE_TOKEN.test(token)) {
    return (
      <Shell>
        <h1 className="text-title font-semibold">This link isn&apos;t valid</h1>
        <p className="text-muted">Check that you copied the whole link, or ask for a new one.</p>
      </Shell>
    );
  }

  // No side effects on load, for anyone: link previews and cross-site requests can't sign anyone in
  // or redeem anything. Visitors click Listen (returning clients can bookmark /review/... instead).
  // The page only READS who is visiting, to pick the copy. Previews carry no cookies: generic copy.
  const user = await getSessionUser();
  const supabase = await createClient();

  if (user && !user.is_anonymous) {
    // RLS lets studio members (and only them) read their projects' links, so a row means "your own link".
    const { data: own, error } = await supabase
      .from("share_links")
      .select("project_id, revoked_at, expires_at")
      .eq("token", token)
      .maybeSingle();
    if (error) console.error("share page own-link check:", error.code, error.message);

    if (own) {
      const closed = !own.revoked_at && isClosed(own.expires_at, new Date());
      return (
        <Shell>
          <h1 className="text-title font-semibold">This is your share link</h1>
          <p className="text-muted">
            {own.revoked_at ? (
              "You revoked it, so your client now sees \"This link is no longer active\"."
            ) : closed && own.expires_at ? (
              <>
                It closed on <LocalDate iso={lastOpenMoment(own.expires_at)} format="day" />, so your client now sees
                &ldquo;This link closed&rdquo;. Change or clear the date in Share to reopen it.
              </>
            ) : (
              "This is the page your client sees."
            )}
          </p>
          {!own.revoked_at && !closed && <OpenButton token={token} label="Preview as client" />}
          <ButtonLink href={`/projects/${own.project_id}`} variant="link">
            Back to project
          </ButtonLink>
        </Shell>
      );
    }

    const { landing, studio } = await linkLanding(token, true);
    if (landing.state === "closed") return <ClosedLink closesAt={landing.closesAt} />;
    if (landing.state === "gone") return <InactiveLink />;
    const released = await ReleasedLanding({ token, studio });
    if (released) return released;
    return (
      <Shell>
        <SharedHeading studio={studio} />
        <p className="text-muted">
          {landing.state === "password" && "They added a password. Type the one they gave you. "}
          Signed in as <span className="font-medium text-foreground">{user.email ?? "your account"}</span>. The mixes will be added to
          this account.
        </p>
        <OpenButton token={token} password={landing.state === "password"} studio={studio} />
        <TermsNote action="listening" />
      </Shell>
    );
  }

  const { landing, studio } = await linkLanding(token, Boolean(user));
  if (landing.state === "closed") return <ClosedLink closesAt={landing.closesAt} />;
  if (landing.state === "gone") return <InactiveLink />;
  // A returning client (an anonymous session with a grant) hears the files are out (#583); nobody else does.
  const released = user ? await ReleasedLanding({ token, studio }) : null;
  if (released) return released;
  return (
    <Shell>
      <SharedHeading studio={studio} />
      <p className="text-muted">
        {landing.state === "password" ? "They added a password. Type the one they gave you." : "No account needed. Listen in your browser."}
      </p>
      <OpenButton token={token} password={landing.state === "password"} studio={studio} />
      <TermsNote action="listening" />
    </Shell>
  );
}
