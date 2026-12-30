import "server-only";
import { timingSafeEqual, createHash } from "node:crypto";
import { createClient as createSupabase } from "@supabase/supabase-js";
import nodemailer, { type Transporter } from "nodemailer";
import { env, serverEnv } from "@/lib/env";
import { siteUrl } from "@/lib/site-url";
import { trackHref } from "@/lib/project-rules";
import {
  mayStartSend,
  renderClientCommentEmail,
  renderClientFilesEmail,
  renderClientVersionEmail,
  renderPaymentClaimedEmail,
  renderProjectApprovedEmail,
  renderReviewEmail,
  renderVersionEmail,
  renderWithdrawalEmail,
  type EmailGroup,
  type RenderedEmail,
} from "@/lib/email-templates";
import type { Database } from "@/lib/database.types";

// Notification email (ADR 0014, #116). The database decides who gets what (outbox, claim functions gated by the
// worker key); this module only sends, sign-in emails included (lib/sign-in-email.ts). It's the ONLY module that reads EMAIL_WORKER_KEY and the SMTP settings.

/** Constant-time check of the drain route's key header against EMAIL_WORKER_KEY. False when either is missing. */
export function workerKeyMatches(given: string | null): boolean {
  const expected = process.env.EMAIL_WORKER_KEY;
  if (!given || !expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

let transport: Transporter | undefined;
function smtp(): Transporter {
  if (transport) return transport;
  const port = Number(process.env.SMTP_PORT ?? 465);
  const user = process.env.SMTP_USER;
  transport = nodemailer.createTransport({
    host: serverEnv("SMTP_HOST"),
    port,
    secure: port === 465,
    auth: user ? { user, pass: serverEnv("SMTP_PASS") } : undefined,
    // Inside the claim's 5-minute lease (ADR 0014).
    connectionTimeout: 60_000,
    greetingTimeout: 60_000,
    socketTimeout: 60_000,
  });
  return transport;
}

type Outgoing = RenderedEmail & { headers?: Record<string, string> };

/** Sends one email, from Mixdown's address. Throws when the mail server doesn't take it. */
export async function sendEmail(to: string, mail: Outgoing): Promise<void> {
  await smtp().sendMail({ from: serverEnv("EMAIL_FROM"), to, subject: mail.subject, text: mail.text, html: mail.html, headers: mail.headers });
}

/**
 * The email for a claimed group, or null when there's nothing left to say. Links go to pages that need sign-in, except a
 * client's version or files email (#262, #456): its button is the client's review link, and it carries one-click unsubscribe headers
 * (RFC 8058) pointing at the Route Handler, while the body's link opens the page with the button.
 */
function render(g: EmailGroup): Outgoing | null {
  if (g.kind === "client_commented") {
    return g.comments.length && g.project_id && g.track_id
      ? renderClientCommentEmail(g, `${siteUrl()}${trackHref(g.project_id, g.track_id)}`)
      : null;
  }
  if (!g.project_id) return null;
  const url = `${siteUrl()}/projects/${g.project_id}`;
  // A client's email (#262 versions, #456 files): the button is their review link, with one-click unsubscribe headers.
  if ((g.kind === "version_uploaded" || g.kind === "files_released") && g.client) {
    if (!g.review_token || !g.unsubscribe_token) return null;
    const token = encodeURIComponent(g.unsubscribe_token);
    const review = `${siteUrl()}/s/${encodeURIComponent(g.review_token)}`;
    const unsubscribe = `${siteUrl()}/unsubscribe/${token}`;
    const headers = { "List-Unsubscribe": `<${siteUrl()}/api/unsubscribe/${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
    if (g.kind === "files_released") {
      return g.files?.items.length ? { ...renderClientFilesEmail({ ...g, files: g.files }, review, unsubscribe), headers } : null;
    }
    return g.versions?.length ? { ...renderClientVersionEmail({ ...g, versions: g.versions }, review, unsubscribe), headers } : null;
  }
  if (g.kind === "version_uploaded") return g.versions?.length ? renderVersionEmail({ ...g, versions: g.versions }, url) : null;
  if (g.kind === "payment_claimed") return g.claim ? renderPaymentClaimedEmail({ ...g, claim: g.claim }, `${url}/delivery`) : null;
  if (g.kind === "approval_withdrawn") return g.withdrawal ? renderWithdrawalEmail({ ...g, withdrawal: g.withdrawal }, url) : null;
  if (!g.review) return null;
  if (g.kind === "review_submitted") return renderReviewEmail({ ...g, review: g.review }, url);
  if (g.kind === "project_approved") return renderProjectApprovedEmail({ ...g, review: g.review }, url);
  return null;
}

/**
 * Claims what's due and sends it: one email per recipient and track, or per recipient and review. Each group is marked sent or failed with the
 * claim's id. Stops starting sends 4 minutes after the claim and gives the rest back (email_release).
 * Never throws: it runs after the drain route has answered.
 */
export async function drainEmail(limit = 50): Promise<{ sent: number; failed: number; skipped: number }> {
  const key = serverEnv("EMAIL_WORKER_KEY");
  // No session: the worker functions are callable by anon, and the key is the gate. Never the service-role key.
  const db = createSupabase<Database>(env.supabaseUrl(), env.supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const claimedAt = Date.now();
  const { data, error } = await db.rpc("email_claim_batch", { p_key: key, p_limit: limit });
  if (error) {
    console.error("email drain: claim failed:", error.code, error.message);
    return { sent: 0, failed: 0, skipped: 0 };
  }
  const groups = (data ?? []) as unknown as EmailGroup[];
  let sent = 0, failed = 0, skipped = 0;
  // Gives a group back unsent: no attempt used, and nothing counted against the caps or the gap.
  const release = async (g: EmailGroup) => {
    const { error: releaseError } = await db.rpc("email_release", {
      p_key: key,
      p_claim_id: g.claim_id,
      p_ids: g.outbox_ids,
      p_send_id: g.send_id,
    });
    if (releaseError) console.error("email drain: release failed:", releaseError.code, releaseError.message);
  };
  for (const g of groups) {
    if (!mayStartSend(claimedAt, Date.now())) {
      skipped++;
      await release(g);
      continue;
    }
    try {
      if (!g.to) throw new Error("recipient has no email address");
      const mail = render(g);
      if (!mail) {
        // Nothing to say: every comment in the group was deleted after the claim, its review is gone, or its versions.
        await release(g);
        continue;
      }
      await sendEmail(g.to, mail);
      const { error: markError } = await db.rpc("email_mark_sent", { p_key: key, p_claim_id: g.claim_id, p_ids: g.outbox_ids });
      if (markError) console.error("email drain: mark sent failed:", markError.code, markError.message);
      sent++;
    } catch (e) {
      failed++;
      const message = e instanceof Error ? e.message : String(e);
      console.error("email drain: send failed:", message);
      const { error: markError } = await db.rpc("email_mark_failed", {
        p_key: key,
        p_claim_id: g.claim_id,
        p_ids: g.outbox_ids,
        p_send_id: g.send_id,
        p_error: message,
      });
      if (markError) console.error("email drain: mark failed failed:", markError.code, markError.message);
    }
  }
  return { sent, failed, skipped };
}
