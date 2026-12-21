// What clients get before release (#427, ADR 0025): the share dialog's questions, mapped onto `projects.client_access`
// and `projects.payment_required`. Shared by the dialog (browser) and its Server Action; the database decides again
// (set_client_access, the projects_payment_not_open check). Pure, so unit/access-rules.spec.ts covers every case.

export type ClientAccess = "listen" | "open" | "preview";

/** The dialog's state: "Get paid before files go out?" (null until answered, on a first share) and the access. */
export type AccessAnswers = { paid: boolean | null; access: ClientAccess };

export function isClientAccess(v: unknown): v is ClientAccess {
  return v === "listen" || v === "open" || v === "preview";
}

/**
 * The answers after the studio answers "Get paid?": what clients hear stays as the studio left it, full quality unless
 * it chose the preview (#849). Yes turns downloads off, because Get paid never goes with them.
 */
export function answerPaid(a: AccessAnswers, paid: boolean): AccessAnswers {
  return { paid, access: paid && a.access === "open" ? "listen" : a.access };
}

/** "What do clients hear?": the preview has no downloads, and going back to full quality leaves them off. */
export function setPreview(a: AccessAnswers, preview: boolean): AccessAnswers {
  if ((a.access === "preview") === preview) return a;
  return { ...a, access: preview ? "preview" : "listen" };
}

/** "Allow downloads before release?": only on full quality, and never with Get paid (the database refuses it too). */
export function setDownloads(a: AccessAnswers, on: boolean): AccessAnswers {
  if (a.access === "preview" || a.paid) return a;
  return { ...a, access: on ? "open" : "listen" };
}

/**
 * How the downloads question shows (mockup 427): hidden while clients hear the preview; disabled with a hint while
 * Get paid is Yes, or while a released delivery waits for payment; else on or off.
 */
export function downloadsQuestion(
  a: AccessAnswers,
  unpaidDelivery: boolean,
): { shown: false } | { shown: true; on: boolean; disabled: boolean; hint: string } {
  if (a.access === "preview") return { shown: false };
  if (unpaidDelivery && a.access !== "open") {
    return {
      shown: true,
      on: false,
      disabled: true,
      hint: "Not while the released files wait for payment. Mark the delivery paid, or withdraw it, first.",
    };
  }
  if (a.paid) return { shown: true, on: false, disabled: true, hint: "Turn off “Get paid” to allow downloads." };
  return { shown: true, on: a.access === "open", disabled: false, hint: "Clients can download the current version of each track." };
}

/** The values to save, or an error for input no dialog sends (the Server Action's check; the database checks again). */
export function checkAccess(
  paid: unknown,
  access: unknown,
): { ok: true; paid: boolean; access: ClientAccess } | { ok: false; error: string } {
  if (typeof paid !== "boolean" || !isClientAccess(access)) return { ok: false, error: "Invalid request." };
  if (paid && access === "open") return { ok: false, error: "Turn off “Get paid” to allow downloads." };
  return { ok: true, paid, access };
}

/** Why Preview is refused when a track's current version is over the 3-hour preview limit (ADR 0026, point 8). */
export const PREVIEW_TOO_LONG =
  "A track is longer than 3 hours, so it can't have a preview. Clients can still hear full quality.";

/** set_client_access's refusals in the studio's words. */
export function accessRefusal(code: string | undefined): string {
  if (code === "MX424") {
    return "A track's preview is still being made. Try again in a minute, or let clients hear full quality for now.";
  }
  if (code === "MX402") return "Not while the released files wait for payment. Mark the delivery paid, or withdraw it, first.";
  if (code === "23514") return "Turn off “Get paid” to allow downloads.";
  if (code === "42501") return "Project not found.";
  return "Couldn't save. Try again.";
}
