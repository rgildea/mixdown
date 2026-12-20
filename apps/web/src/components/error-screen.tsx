import "client-only";

import { useEffect } from "react";
import { Button, ButtonLink, PageHeader, cx } from "@/components/ui";

/**
 * The "Something went wrong" screen every error boundary shows (#39): the action that may fix it, Back to projects (only
 * where an engineer is: a client on a review link would land on sign-in), and the error ID that matches the server log.
 * `standalone` adds the page shell's padding, for boundaries that render without a layout around them (the root
 * `error.tsx` and `global-error.tsx`).
 */
export function ErrorScreen({
  error,
  action,
  backToProjects,
  standalone = false,
}: {
  error: unknown;
  action: { label: string; onClick: () => void };
  backToProjects: boolean;
  standalone?: boolean;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  // Next 16: a Server Component's error arrives as an Error with a digest; a client one may be any value.
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;

  return (
    <main className={cx("flex flex-col gap-3", standalone && "mx-auto w-full max-w-wide px-4 py-8 sm:px-6")}>
      <PageHeader title="Something went wrong" />
      <p className="text-muted">This page couldn&apos;t load. It&apos;s probably temporary.</p>
      <div className="flex items-center gap-4">
        <Button variant="primary" onClick={() => action.onClick()}>
          {action.label}
        </Button>
        {backToProjects && (
          <ButtonLink href="/projects" variant="link">
            Back to projects
          </ButtonLink>
        )}
      </div>
      {digest && <p className="text-xs text-subtle">Error ID: {digest}</p>}
    </main>
  );
}
