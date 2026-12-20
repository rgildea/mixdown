import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, Tag, buttonClasses } from "@/components/ui";
import { ReviewHeader } from "@/components/review-header";
import { getSessionUser } from "@/lib/auth";
import { pageTitle } from "@/lib/project-rules";
import { SITE_DESCRIPTION } from "@/lib/site";

export const metadata: Metadata = { title: pageTitle("Mix review and approval") };

// The source, in one place so it's easy to hide if the repo goes private again (#378).
const REPO = "github.com/rgildea/mixdown";

const FEATURES = [
  {
    title: "One review, one email",
    text: "Your client goes through the whole project, approves or asks for changes on each track, and sends it once.",
  },
  {
    title: "Louder doesn't win",
    text: "Versions play at matched loudness by default, and the page shows the gain it applied.",
  },
  {
    title: "A record of who approved what",
    text: "Name, time, version and file fingerprint for every approval, printable, and your client sees it too.",
  },
];

/**
 * The public home page (#378, mockup B of #537): what Mixdown is, Sign in for invited engineers, and the way to the
 * source for developers. A signed-in engineer gets the same page with Your projects; no redirect, because an anonymous
 * review-link client is signed in too and `/projects` isn't theirs.
 */
export default async function Home() {
  const user = await getSessionUser();
  const engineer = user && !user.is_anonymous;
  const footerLink = buttonClasses({ variant: "subtle-link", size: "sm", className: "text-xs" });

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-wide flex-col px-4 py-8 sm:px-6">
      <ReviewHeader user={user} />
      <main className="flex flex-1 flex-col gap-12 py-10 sm:pt-24">
        <div className="flex max-w-160 flex-col gap-5">
          <Tag tone="accent" className="w-fit gap-1.5">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            Private beta · invite only
          </Tag>
          <h1 className="text-display font-semibold">Mix review and approval, by link.</h1>
          <p className="text-lg text-muted">{SITE_DESCRIPTION}</p>
          {engineer ? (
            <ButtonLink href="/projects" variant="primary" size="lg" className="w-fit">
              Your projects
            </ButtonLink>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <ButtonLink href="/login" variant="primary" size="lg">
                  Sign in
                </ButtonLink>
                <p className="text-sm text-subtle">Engineers sign in with the address they were invited with.</p>
              </div>
              <p className="text-sm text-subtle">
                Got a link from your engineer? Open it from their message: there&apos;s nothing to sign in to.
              </p>
            </>
          )}
        </div>

        <section aria-labelledby="what-it-does" className="flex max-w-180 flex-col gap-3">
          <h2 id="what-it-does" className="text-heading font-semibold">
            What it does
          </h2>
          <ol className="flex flex-col rounded-card border border-line bg-surface px-5 py-2">
            {FEATURES.map((f, i) => (
              <li key={f.title} className="flex gap-3 border-t border-line py-3 first:border-t-0">
                <span aria-hidden="true" className="min-w-5 pt-0.5 font-mono text-xs text-subtle">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="font-medium">{f.title}</h3>
                  <p className="text-sm text-muted">{f.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>
      <footer className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-xs text-subtle">
        <span>
          Built in the open:{" "}
          <a href={`https://${REPO}`} className={`${footerLink} font-mono`}>
            {REPO}
          </a>
        </span>
        <a href={`https://${REPO}/blob/main/LICENSE.md`} className={footerLink}>
          License (FSL-1.1-MIT)
        </a>
        <a href={`https://${REPO}/blob/main/docs/architecture.md`} className={footerLink}>
          How it&apos;s built
        </a>
        <Link href="/terms" className={footerLink}>
          Terms and privacy
        </Link>
      </footer>
    </div>
  );
}
