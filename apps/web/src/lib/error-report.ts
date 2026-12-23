import type { BrowserOptions, ErrorEvent, ExhaustiveDataCollection } from "@sentry/nextjs";
import { scrubDeep } from "@/lib/error-report-rules";

// Sentry's options shared by the server (instrumentation.ts) and the browser (instrumentation-client.ts), ADR 0031
// decision 1, #735. No DSN (local, CI, a preview without one) means the SDK sends nothing. No tracing and no session
// replay: errors only.

// Every kind of data the SDK can collect is named and turned off: ExhaustiveDataCollection makes an SDK update that adds
// a kind fail the typecheck, so nothing new is collected without a decision. Headers and cookies are off too: the
// Referer header holds the page's URL (a review link's token) and the cookies hold the sign-in session. Stack frame
// variables could hold a token or a signed URL; the source lines around a frame are our own code.
const dataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies ExhaustiveDataCollection;

/**
 * An error report without its culture context: the SDK adds the visitor's locale and time zone, and a time zone names a
 * city (`Europe/Berlin`). No SDK data-collection option covers it (#915). The location Sentry works out from the IP
 * address never passes through here: a scrubbing rule in the Sentry project removes that (docs/development.md).
 */
function dropCulture(event: ErrorEvent): ErrorEvent {
  delete event.contexts?.culture;
  return event;
}

/** The options both runtimes pass to Sentry.init, before each adds its own integrations. */
export const errorReportOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  dataCollection,
  beforeSend: (event) => scrubDeep(dropCulture(event)),
  beforeBreadcrumb: (breadcrumb) => scrubDeep(breadcrumb),
} satisfies BrowserOptions;
