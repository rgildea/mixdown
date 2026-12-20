import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import { Alert, Button } from "@/components/ui";
import { ReviewHeader } from "@/components/review-header";
import { getCurrentUser } from "@/lib/auth";
import { getProfileName } from "@/lib/profile";
import { pageTitle } from "@/lib/project-rules";
import { TERMS_SHORT, TERMS_VERSION, termsUpdatedLabel } from "@/lib/terms";
import { getOwnWorkspace, getTermsState } from "@/lib/workspace";
import { WelcomeForm } from "./welcome-form";

export const metadata: Metadata = { title: pageTitle("Welcome") };

/**
 * The step before an engineer's projects (#734, mockup B of #537, ADR 0032): every studio page sends them here until
 * they accept the current beta Terms. A first sign-in also asks for their name and studio name (both optional); after a
 * Terms bump it says the terms changed and asks for the Terms only. The sign-in shell, as /login: it's part of signing in.
 */
export default async function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  const user = await getCurrentUser();
  const terms = await getTermsState();
  if (terms === "current") redirect("/projects");
  const again = terms === "older";
  const { changed } = await searchParams;

  let names: { name: string; studio: string | null | undefined } | null = null;
  if (!again) {
    const [name, workspace] = await Promise.all([getProfileName(user.id), getOwnWorkspace()]);
    names = { name, studio: workspace.role === "owner" ? workspace.name : undefined };
  }
  const updated = termsUpdatedLabel();

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-wide flex-col px-4 py-8 sm:px-6">
      <ReviewHeader user={null} />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-7 py-10">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-title font-semibold">{again ? "The beta terms changed" : "Welcome to Mixdown"}</h1>
          <p className="text-muted">
            {again
              ? `They were updated on ${updated}. Agree to the new version to get back to your projects.`
              : "Two things before your projects."}
          </p>
        </header>
        {changed && <Alert tone="danger">The beta terms changed while this page was open. Read the new version and agree again.</Alert>}
        <WelcomeForm version={TERMS_VERSION} names={names}>
          <section aria-label="Beta terms" className="flex flex-col gap-2.5">
            {!again && <h2 className="text-heading font-semibold">Beta terms</h2>}
            <p className="border-l-[3px] border-accent-line py-0.5 pl-3 text-sm text-muted">{TERMS_SHORT}</p>
            <p className="text-sm">
              <Link href="/terms" className="text-muted underline decoration-line-active underline-offset-4 hover:text-foreground">
                Read the terms and privacy notice
              </Link>{" "}
              <span className="text-xs text-subtle">
                (version {TERMS_VERSION}, {updated})
              </span>
            </p>
          </section>
        </WelcomeForm>
        <form action={signOut} className="-mt-5 text-sm text-subtle">
          {again ? (
            <>
              Not now?{" "}
              <Button type="submit" variant="subtle-link">
                Sign out
              </Button>
              . Your projects stay as they are.
            </>
          ) : (
            <>
              Signed in as <span className="font-mono">{user.email}</span> ·{" "}
              <Button type="submit" variant="subtle-link">
                Sign out
              </Button>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
