/**
 * The theme switch (#242, design A): Dark (the default everywhere, whatever the device), Light, or System (follows the
 * device). Stored in a cookie only, so the server renders the page in it with no flash; it follows the browser, not the
 * person, and nothing is in the database. The root layout puts it on `<html data-theme>`, which globals.css reads.
 */
export const THEMES = ["dark", "light", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = "mixdown-theme";

/** A year, in seconds: the choice lasts until the person changes it or clears their cookies. */
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The cookie's value as a theme: anything missing or unknown is Dark, the default. */
export function parseTheme(value: string | null | undefined): Theme {
  return (THEMES as readonly string[]).includes(value ?? "") ? (value as Theme) : "dark";
}

/** The `document.cookie` string that stores a choice for the whole site. Readable by the page (not HttpOnly): it's
 * only a display preference, and the switch writes it without a round trip. */
export function themeCookie(theme: Theme, secure: boolean): string {
  return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** The theme stored in a `document.cookie` string: for global-error.tsx, which replaces the root layout that would
 * otherwise set it from the request's cookies. */
export function themeFromCookies(cookies: string): Theme {
  const pair = cookies.split("; ").find((c) => c.startsWith(`${THEME_COOKIE}=`));
  return parseTheme(pair?.slice(THEME_COOKIE.length + 1));
}
