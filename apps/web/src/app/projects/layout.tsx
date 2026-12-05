import { getCurrentUser } from "@/lib/auth";
import { SiteHeader } from "@/components/site-header";
import { TrackUploads } from "./track-uploads";
import { UploadsIndicator } from "./upload-progress";

// finishUpload (a Server Action on every page here) runs the audio worker in after() (ADR 0026, #455): give it the
// worker route's time limit, so a long preview isn't cut off and left to the once-a-minute retry.
export const maxDuration = 800;

// Shows the user and redirects signed-out visitors, and holds every project's uploads (#365, ADR 0022): they keep going
// while the engineer moves between projects and the Projects page, with progress in the header (UploadsIndicator).
// Layouts don't protect pages (they render in parallel and don't re-run on client navigation): every page here calls getCurrentWorkspace() itself.
export default async function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  const user = await getCurrentUser();
  return (
    <div className="mx-auto flex w-full max-w-wide flex-col gap-8 px-4 py-8 sm:px-6 print:p-0">
      <TrackUploads>
        <SiteHeader user={user} status={<UploadsIndicator />} />
        {children}
      </TrackUploads>
    </div>
  );
}
