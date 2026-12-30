import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { Wordmark } from "@/components/ui";
import { SiteHeader } from "@/components/site-header";
import { ThemeSwitch } from "@/components/theme-switch";
import { getSessionUser, isEngineer } from "@/lib/auth";
import { cx } from "@/components/ui";
import { ClientMenu } from "@/components/client-menu";
import { displayName } from "@/lib/comments";

/**
 * The header of the pages a share link reaches (#83, mockup A): the review page, its approval record, the link's landing
 * page and the not-available pages. A signed-in engineer gets their usual SiteHeader; anyone else (a guest, or a
 * visitor with no session) gets the mark alone, not a link, with the same rule under it. No sign out for a guest:
 * it would end their link session and their comments would stop being theirs. A client with an account (#434) gets their
 * menu beside the theme switch (#242 A), which everyone has, top right.
 */
export async function ReviewHeader({ user }: { user: User | null }) {
  if (user && (await isEngineer())) return <SiteHeader user={{ id: user.id, email: user.email ?? null }} />;
  return (
    <header className="flex items-center justify-between gap-4 border-b border-line pb-4 print:hidden">
      <Wordmark />
      <div className="flex min-w-0 items-center gap-3">
        <ThemeSwitch />
        {user?.email && <ClientMenu name={displayName(user)} email={user.email} />}
      </div>
    </header>
  );
}

/**
 * For a studio member on their own project's review link (#83, mockup A): says this is the client's page and goes back
 * to the project. Hidden in print.
 */
export function ClientPreviewLine({ projectId }: { projectId: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-control border border-line-strong bg-surface-sunken px-3 py-2 text-sm text-muted print:hidden">
      <p>
        <span className="font-medium text-foreground">Client preview.</span> This is the page your client sees.
      </p>
      <Link href={`/projects/${projectId}`} className="text-accent-text underline decoration-accent-line underline-offset-4">
        Back to project
      </Link>
    </div>
  );
}

/**
 * A short centred message under the link pages' header (#83): the link's landing page and the not-available pages.
 */
export async function ReviewMessagePage({ children, className }: { children: React.ReactNode; className?: string }) {
  const user = await getSessionUser();
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-wide flex-col px-4 py-8 sm:px-6">
      <ReviewHeader user={user} />
      <main className={cx("mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-10 text-center", className)}>
        {children}
      </main>
    </div>
  );
}
