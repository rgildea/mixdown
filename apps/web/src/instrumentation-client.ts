import * as Sentry from "@sentry/nextjs";
import { errorReportOptions } from "@/lib/error-report";

// Browser errors go to Sentry (ADR 0031 decision 1, #735): uncaught errors and rejections, and errors an error.tsx
// boundary catches (Next reports those to the window). global-error.tsx reports its own.
Sentry.init(errorReportOptions);
