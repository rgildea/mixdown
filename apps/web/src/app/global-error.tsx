"use client"; // Error boundaries must be Client Components

import { useEffect, useSyncExternalStore } from "react";
import * as Sentry from "@sentry/nextjs";
import "./globals.css";
import { fontVariables } from "./fonts";
import { ErrorScreen } from "@/components/error-screen";
import { themeFromCookies } from "@/lib/theme-rules";
import { pageTitle } from "@/lib/project-rules";

const noChanges = () => () => {};

// A failure in the root layout itself (#39). This replaces the root layout, so it brings its own <html>, styles, fonts
// and theme: the server can't read the cookie here, so the page renders Dark and takes the stored theme once hydrated.
// Reload, not retry: the whole document failed, and a full load runs the root layout again from scratch. No Back to
// projects: this can be anyone's page, a client's included. Reported to Sentry here, as ADR 0031 and the SDK's Next.js
// setup say; if Next also reports it to the window, the SDK's dedupe drops the second copy.
export default function GlobalError({ error }: { error: unknown }) {
  const theme = useSyncExternalStore(noChanges, () => themeFromCookies(document.cookie), () => "dark");
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en" data-theme={theme} className={`${fontVariables} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <title>{pageTitle("Something went wrong")}</title>
        <ErrorScreen error={error} action={{ label: "Reload", onClick: () => window.location.reload() }} backToProjects={false} standalone />
      </body>
    </html>
  );
}
