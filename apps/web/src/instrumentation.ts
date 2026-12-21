import * as Sentry from "@sentry/nextjs";
import { errorReportOptions } from "@/lib/error-report";

// Server errors go to Sentry (ADR 0031 decision 1, #735). onRequestError reports what Next catches in Server
// Components, Route Handlers, Server Actions and the proxy; the console integration reports every console.error, so
// an error we log and carry on from (the audio worker, email) is seen too.

/** Starts Sentry once per server instance (Node only: the app has no Edge routes). */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  Sentry.init({
    ...errorReportOptions,
    integrations: [Sentry.captureConsoleIntegration({ levels: ["error"] })],
  });
}

/** Next calls this with each error it catches while handling a request. */
export const onRequestError = Sentry.captureRequestError;
