"use client"; // Error boundaries must be Client Components

import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/components/error-screen";

// Catches what no deeper boundary does, layouts included: a segment's error.tsx doesn't wrap the layout beside it, so a
// failure in projects/layout.tsx or profile/layout.tsx lands here (#39). So do failures on pages with no boundary of
// their own (review and share links, sign-in, help, terms). The layout failed, so there's no header. Back to projects
// only in the engineer's areas: a client on a review link would land on sign-in.
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = usePathname();
  const engineer = pathname.startsWith("/projects") || pathname.startsWith("/profile");
  return <ErrorScreen error={error} action={{ label: "Try again", onClick: retry }} backToProjects={engineer} standalone />;
}
