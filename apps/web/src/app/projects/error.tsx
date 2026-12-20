"use client"; // Error boundaries must be Client Components

import { ErrorScreen } from "@/components/error-screen";

// Next 16: boundaries receive `retry` (re-fetch + re-render), and `error` may not be an Error.
export default function ProjectsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} action={{ label: "Try again", onClick: retry }} backToProjects />;
}
