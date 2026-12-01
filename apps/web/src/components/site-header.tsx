import Link from "next/link";
import { Button, Wordmark } from "@/components/ui";
import { signOut } from "@/app/auth/actions";
import type { CurrentUser } from "@/lib/auth";

/** The engineer's header: mark, navigation, who's signed in, sign out. Engineers only (never shows a client). */
export function SiteHeader({ user }: { user: CurrentUser }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line pb-4 print:hidden">
      <Wordmark href="/projects" />
      <nav aria-label="Account" className="flex items-center gap-4 text-sm text-muted">
        <Link href="/profile" className="hover:text-foreground">
          Profile
        </Link>
        <span className="font-mono text-xs">{user.email}</span>
        <form action={signOut}>
          <Button type="submit" variant="link" size="md">
            Sign out
          </Button>
        </form>
      </nav>
    </header>
  );
}
