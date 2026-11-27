import Link from "next/link";
import { cx } from "@/components/ui";

/**
 * The one faint shrink-wrap line under a page's main action (#222; ADR 0015's consent pattern). Nothing is recorded:
 * acceptance records are #146.
 */
export function TermsNote({ action, className }: { action: string; className?: string }) {
  return (
    <p className={cx("text-xs text-faint", className)}>
      By {action} you agree to the{" "}
      <Link href="/terms" className="text-subtle underline decoration-line-active underline-offset-[3px] hover:text-foreground">
        beta terms and privacy notice
      </Link>
      .
    </p>
  );
}

/** A quiet footer at the bottom of the client's review page (#222). */
export function BetaFooter() {
  return (
    <footer className="flex flex-wrap justify-between gap-3 border-t border-line pt-3.5 text-xs text-faint">
      <span>Mixdown beta</span>
      <Link href="/terms" className="text-subtle underline decoration-line-active underline-offset-[3px] hover:text-foreground">
        Terms and privacy
      </Link>
    </footer>
  );
}
