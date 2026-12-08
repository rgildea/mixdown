import Link from "next/link";

// The delivery line under a track on the project page (#103, mockup B): "vN is newer than delivered vM". The question
// after an upload of an approved track went with #585: Upload asks before it uploads (render-ask.tsx).

/** "v3 is newer than delivered v2. Release again to send it." */
export function NewerThanDelivered({ projectId, newer, delivered }: { projectId: string; newer: number; delivered: number }) {
  return (
    <p className="border-l-2 border-accent-line pl-3 text-sm text-muted" data-testid="newer-than-delivered">
      v{newer} is newer than delivered v{delivered}.{" "}
      <Link href={`/projects/${projectId}/delivery?again`} className="underline decoration-line-active underline-offset-4 hover:text-foreground">
        Release again
      </Link>{" "}
      to send it.
    </p>
  );
}
