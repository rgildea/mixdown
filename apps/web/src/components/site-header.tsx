import Link from "next/link";
import type { ReactNode } from "react";
import { Button, Wordmark } from "@/components/ui";
import { signOut } from "@/app/auth/actions";
import type { CurrentUser } from "@/lib/auth";
import { ThemeSwitch } from "@/components/theme-switch";

/**
 * The engineer's header: mark, navigation, who's signed in, sign out. Engineers only (never shows a client). `status`
 * sits before Profile (the /projects upload indicator, #365); on a phone it stays on the mark's line and the account
 * links wrap below. The theme switch (#242 A) ends the mark's line, before the account links: on a phone it stays top
 * right and the links wrap under it.
 */
export function SiteHeader({ user, status }: { user: CurrentUser; status?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-4 print:hidden">
      <Wordmark href="/projects" />
      {status}
      <ThemeSwitch className="ml-auto" />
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
