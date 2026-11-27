import { TrackUploads } from "./track-uploads";

// Holds the project page's uploads, so they survive its re-renders and track switches (#246). Reads no data: the page
// authorizes itself.
export default function ProjectLayout({ children }: LayoutProps<"/projects/[id]">) {
  return <TrackUploads>{children}</TrackUploads>;
}
