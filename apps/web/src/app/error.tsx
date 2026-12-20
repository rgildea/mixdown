"use client"; // Error boundaries must be Client Components

import { ErrorScreen } from "@/components/error-screen";

// Catches what no deeper boundary does, layouts included: a segment's error.tsx doesn't wrap the layout beside it, so a
// failure in projects/layout.tsx or profile/layout.tsx lands here (#39). The layout failed, so there's no header.
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} action={{ label: "Try again", onClick: retry }} standalone />;
}
