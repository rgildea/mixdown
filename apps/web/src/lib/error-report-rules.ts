// What an error report may carry (ADR 0031 decision 1, #735). Every URL, breadcrumb and transaction name passes
// through here before it leaves for Sentry: email addresses are replaced by `[email]` (a client's address in an SMTP
// rejection), query strings and fragments are dropped (a signed R2 URL carries its signature in the query, a sign-in
// link its token in the fragment), and the path segment after a token route is replaced by `[token]` (a review link
// token opens a client's project). Pure, so `unit/error-report-rules.spec.ts` covers every case;
// `src/lib/error-report.ts` applies it to Sentry's events.

/**
 * The routes whose next path segment is a secret, one per `[token]` folder under `src/app`. A unit test fails when a
 * `[token]` folder is missing here.
 */
export const TOKEN_ROUTES = ["/s/", "/unsubscribe/", "/api/unsubscribe/"] as const;

export const TOKEN_PLACEHOLDER = "[token]";

/** A path with the segment after a token route replaced: `/s/abc/x` → `/s/[token]/x`. Other paths unchanged. */
export function scrubPath(path: string): string {
  for (const route of TOKEN_ROUTES) {
    if (!path.startsWith(route)) continue;
    const rest = path.slice(route.length);
    if (rest === "") return path;
    const slash = rest.indexOf("/");
    return route + TOKEN_PLACEHOLDER + (slash === -1 ? "" : rest.slice(slash));
  }
  return path;
}

const ABSOLUTE = /^[a-z][a-z\d+.-]*:\/\//i;

/**
 * A URL with no query string or fragment and its token segment replaced. Absolute URLs stay absolute and relative
 * ones relative; a string that isn't a URL comes back as scrubText would return it.
 */
export function scrubUrl(url: string): string {
  if (ABSOLUTE.test(url)) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return scrubText(url);
    }
    return `${parsed.protocol}//${parsed.host}${scrubPath(parsed.pathname)}`;
  }
  if (url.startsWith("/")) return scrubPath(url.split(/[?#]/)[0]);
  return scrubText(url);
}

// A URL inside free text: up to whitespace, a quote or a bracket.
const URL_IN_TEXT = /[a-z][a-z\d+.-]*:\/\/[^\s"'`<>()[\]{}]+/gi;
// A root-relative path inside free text, starting the text or after whitespace, a quote, a bracket, `=` or `:` (not
// the `//` of a URL).
const PATH_IN_TEXT = /(^|[\s"'`(=:[{])(\/(?!\/)[^\s"'`<>()[\]{}]*)/g;

// An email address inside free text (a client's address in an SMTP rejection, a Postgres error). Any letters, not only
// ASCII (`josé@…`, an IDN domain). The local part starts with a letter, digit or `_.+-`, so a quote before the address
// stays outside the match, and never mid-name: `o'brien@…` is matched whole. It may hold `=` (bounce addresses carry the
// recipient as `bounce+name=domain@…`), so `email=a@…` is replaced whole: when in doubt it scrubs more, never less.
// The match stops at whitespace, brackets, quotes and the other characters that delimit an address in a message.
const EMAIL_IN_TEXT =
  /(?<![\p{L}\p{N}_.+-])(?<![\p{L}\p{N}]')[\p{L}\p{N}_.+-][^\s<>"`(),;:@[\]/]*@(?:[^\s<>"'`(),;:=@[\]/.]+\.)+[^\s<>"'`(),;:=@[\]/.]+/gu;

export const EMAIL_PLACEHOLDER = "[email]";

/**
 * Free text (an error message, a console line, a transaction name) with every URL and root-relative path in it
 * scrubbed as scrubUrl does, and every email address replaced by `[email]`.
 */
export function scrubText(text: string): string {
  return text
    .replace(URL_IN_TEXT, (url) => scrubUrl(url))
    .replace(EMAIL_IN_TEXT, EMAIL_PLACEHOLDER)
    .replace(PATH_IN_TEXT, (_, before: string, path: string) => before + scrubPath(path.split(/[?#]/)[0]));
}

/**
 * A copy of an error report (or a breadcrumb) with scrubText applied to every string in it, at any depth: Sentry puts
 * the request path in several places (the request, the transaction, the `nextjs` context, messages), so the whole
 * report is scrubbed rather than a list of fields. Anything else that isn't a plain object or array (an Error or a
 * class instance in a console breadcrumb's arguments) becomes its scrubbed string.
 */
export function scrubDeep<T>(value: T): T {
  return scrubValue(value) as T;
}

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(scrubValue);
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return scrubText(String(value));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubValue(v)]));
}
