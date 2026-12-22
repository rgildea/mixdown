import * as Sentry from "@sentry/nextjs";
import { pageChangeStarted } from "@/components/page-line";
import { errorReportOptions } from "@/lib/error-report";

// Browser errors go to Sentry (ADR 0031 decision 1, #735): uncaught errors and rejections, and errors an error.tsx
// boundary catches (Next reports those to the window). global-error.tsx reports its own.
Sentry.init(errorReportOptions);

/** Next's hook for the start of an in-app page change: the line at the top of the window (#813). */
export function onRouterTransitionStart(_url: string, type: "push" | "replace" | "traverse") {
  pageChangeStarted(type);
}
