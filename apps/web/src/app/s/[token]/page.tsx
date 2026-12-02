import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { ReviewMessagePage } from "@/components/review-header";
import { getSessionUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { SHARE_TOKEN } from "@/lib/share-token";
import { TermsNote } from "@/components/terms-note";
import { OpenButton } from "./open-button";

// Link previews should say nothing about the project (the page doesn't know it until redeemed anyway). "Mixes" fits a
// single and an album without naming either (#20).
export const metadata: Metadata = { title: "Mixes have been shared with you · Mixdown", robots: { index: false } };

// The link pages' header (#83): an engineer's own header, else the mark alone.
function Shell({ children }: { children: React.ReactNode }) {
  return <ReviewMessagePage className="gap-6">{children}</ReviewMessagePage>;
}

/**
 * The studio behind an active link (#80, decided: yes), before it is redeemed: only its name, never the project. Null for
 * an unknown, revoked or expired link, or a studio with no name. The function is open to anon: the token is the secret.
 */
async function linkStudioName(token: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("share_link_studio_name", { link_token: token });
  if (error) console.error("share_link_studio_name:", error.code, error.message);
  return data ?? null;
}

// "Northside Studio shared mixes with you" (#80, 80-landing); the generic line when the studio has no name.
function SharedHeading({ studio }: { studio: string | null }) {
  return (
    <h1 className="break-words text-title font-semibold">
      {studio ? `${studio} shared mixes with you` : "Mixes have been shared with you"}
    </h1>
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
      .select("project_id, revoked_at")
      .eq("token", token)
      .maybeSingle();
    if (error) console.error("share page own-link check:", error.code, error.message);

    if (own) {
      return (
        <Shell>
          <h1 className="text-title font-semibold">This is your share link</h1>
          <p className="text-muted">
            {own.revoked_at
              ? "You revoked it, so your client now sees \"This link is no longer active\"."
              : "This is the page your client sees."}
          </p>
          {!own.revoked_at && <OpenButton token={token} label="Preview as client" />}
          <ButtonLink href={`/projects/${own.project_id}`} variant="link">
            Back to project
          </ButtonLink>
        </Shell>
      );
    }

    const studio = await linkStudioName(token);
    return (
      <Shell>
        <SharedHeading studio={studio} />
        <p className="text-muted">
          Signed in as <span className="font-medium text-foreground">{user.email ?? "your account"}</span>. The mixes will be added to
          this account.
        </p>
        <OpenButton token={token} />
        <TermsNote action="listening" />
      </Shell>
    );
  }

  const studio = await linkStudioName(token);
  return (
    <Shell>
      <SharedHeading studio={studio} />
      <p className="text-muted">No account needed. Listen in your browser.</p>
      <OpenButton token={token} />
      <TermsNote action="listening" />
    </Shell>
  );
}
