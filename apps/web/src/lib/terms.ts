// The beta Terms and privacy notice (#222). Bump both when the text on /terms changes. Engineers accept a version at
// first sign-in and again after each bump (ADR 0032, #734): a bump also needs a migration replacing
// private.terms_version() with the same value (parity/terms.spec.ts checks they agree).
export const TERMS_VERSION = "beta-2";
export const TERMS_UPDATED = "2026-12-02";

/** The Terms' short version, on `/terms` and on the step that asks an engineer to accept them (`/welcome`). */
export const TERMS_SHORT =
  "Mixdown is a free, invite-only beta. Your mixes stay yours, keep your own copies, only share audio you're allowed to, and anyone with a review link can listen, comment and approve. We store as little as we can and never sell it.";

/** The date the Terms were last updated, as `/terms` writes it ("2 December 2026"). */
export const termsUpdatedLabel = () =>
  new Date(`${TERMS_UPDATED}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
