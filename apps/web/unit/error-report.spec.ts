import { expect, test } from "@playwright/test";
import * as Sentry from "@sentry/nextjs";
import { TOKEN_ROUTES } from "@/lib/error-report-rules";
import { errorReportOptions } from "@/lib/error-report";

// The SDK itself, with the app's options and a transport that keeps what would be sent: an error on each token route,
// reported the way Next reports it (onRequestError), with a console.error, a navigation and a signed fetch before it,
// leaves no token, signature, email address, cookie or Referer in what goes to Sentry (ADR 0031, #735), and no time zone or
// locale: a time zone names a city (#915). Both are set as the browser SDK sets them.

const TOKEN = "tOkEn0123456789secret";
const SIGNATURE = "sIgNaTuRe9876543210";
const CLIENT_EMAIL = "client.name@example.test";
const TIME_ZONE = "Europe/Berlin";
const LOCALE = "de-DE";
const sent: string[] = [];

test.beforeAll(() => {
  Sentry.init({
    ...errorReportOptions,
    dsn: "https://public@example.test/1",
    integrations: [Sentry.captureConsoleIntegration({ levels: ["error"] })],
    transport: () => ({
      send: async (envelope: unknown) => {
        sent.push(JSON.stringify(envelope));
        return {};
      },
      flush: async () => true,
    }),
  });
});

test.afterAll(() => Sentry.close());

for (const route of TOKEN_ROUTES) {
  test(`an error on ${route}[token] sends no token`, async () => {
    sent.length = 0;
    const page = `https://mixdown.audio${route}${TOKEN}`;
    Sentry.withIsolationScope((scope) => {
      scope.setContext("culture", { calendar: "gregory", locale: LOCALE, timezone: TIME_ZONE });
      Sentry.addBreadcrumb({ category: "navigation", data: { from: "/projects", to: `${route}${TOKEN}?ref=${SIGNATURE}` } });
      Sentry.addBreadcrumb({ category: "fetch", data: { url: `https://acct.r2.example/a.flac?X-Amz-Signature=${SIGNATURE}` } });
      console.error(`load failed for ${page}?sig=${SIGNATURE}`);
      console.error(`email drain: send failed: 550 5.1.1 <${CLIENT_EMAIL}>: Recipient address rejected`);
      Sentry.captureRequestError(
        new Error(`render failed at ${route}${TOKEN}`),
        {
          path: `${route}${TOKEN}?sig=${SIGNATURE}`,
          method: "GET",
          headers: { referer: page, cookie: `mixdown-theme=${SIGNATURE}`, "user-agent": "test", "x-note": SIGNATURE },
        },
        {
          routerKind: "App Router",
          routePath: `${route}[token]`,
          routeType: "render",
        },
      );
    });
    await Sentry.flush(2000);
    const all = sent.join("\n");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(all).toContain(`render failed at ${route}[token]`);
    expect(all).toContain(`load failed for https://mixdown.audio${route}[token]`);
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(SIGNATURE);
    expect(all).toContain("email drain: send failed: 550 5.1.1 <[email]>");
    expect(all).not.toContain(CLIENT_EMAIL);
    expect(all).not.toContain(TIME_ZONE);
    expect(all).not.toContain(LOCALE);
  });
}
