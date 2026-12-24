import "client-only";
import Link from "next/link";
import { ErrorText } from "@/components/ui";
import { DELIVERED_DELETE_MESSAGE } from "@/lib/delivery-rules";

/** A failed track or version delete: when the active delivery lists it, with a link to where it's withdrawn (#934). */
export function DeleteError({ error, projectId }: { error: string; projectId: string }) {
  return (
    <ErrorText>
      {error}
      {error === DELIVERED_DELETE_MESSAGE && (
        <>
          {" "}
          <Link
            href={`/projects/${projectId}/delivery`}
            // The header link's 34 px hit area for phones (design system: touch targets).
            className="relative whitespace-nowrap text-foreground underline decoration-line-active underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2 hover:decoration-foreground"
          >
            View delivery
          </Link>
        </>
      )}
    </ErrorText>
  );
}
