// Notification email content (ADR 0014, #116, approved mockup). Pure functions: no secrets, no I/O, so the unit tests
// in apps/web/unit/ cover them. Every client-written value (comment text, author name, song title, studio name) is
// HTML-escaped, and the only link is built from the song id. No audio or share links (#116).

import { formatTimecode } from "./comment-rules";

export const MAX_EMAIL_BODY = 500;

export type EmailComment = {
  version_number: number;
  at_ms: number | null;
  body: string;
  author_name: string;
  created_at: string;
};

/** One claimed group from email_claim_batch: one email to one recipient about one song. */
export type EmailGroup = {
  send_id: string;
  claim_id: string;
  kind: string;
  recipient_user_id: string | null;
  to: string | null;
  song_id: string;
  song_title: string | null;
  studio: string | null;
  outbox_ids: string[];
  comments: EmailComment[];
};

export type RenderedEmail = { subject: string; text: string; html: string };

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Up to 500 characters, cut with "…" (on a code point, never half an emoji). */
export function cutBody(body: string): string {
  const chars = Array.from(body.trim());
  return chars.length <= MAX_EMAIL_BODY ? chars.join("") : `${chars.slice(0, MAX_EMAIL_BODY - 1).join("").trimEnd()}…`;
}

/** "J.M.", "K.L. and J.M.", "A, B and C": distinct names in the order they first commented. */
export function joinNames(names: string[]): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? "";
  return `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

/** The app's order (#116): whole-mix comments first, then by version and timecode, then oldest first. */
export function emailOrder(a: EmailComment, b: EmailComment): number {
  if ((a.at_ms === null) !== (b.at_ms === null)) return a.at_ms === null ? -1 : 1;
  if (a.version_number !== b.version_number) return a.version_number - b.version_number;
  if (a.at_ms !== b.at_ms) return (a.at_ms ?? 0) - (b.at_ms ?? 0);
  return a.created_at.localeCompare(b.created_at);
}

const where = (c: EmailComment) => (c.at_ms === null ? "Whole mix" : formatTimecode(c.at_ms));

/** The subject line: "{song}: N new comments from {names}", or for one, "{song}: {name} commented at 0:42". */
export function emailSubject(song: string, comments: EmailComment[]): string {
  if (comments.length === 1) {
    const c = comments[0];
    return `${song}: ${c.author_name} commented ${c.at_ms === null ? "on the whole mix" : `at ${formatTimecode(c.at_ms)}`}`;
  }
  return `${song}: ${comments.length} new comments from ${joinNames(comments.map((c) => c.author_name))}`;
}

// Control room colours (docs/design-system.md), light by default with a dark variant. Inline styles carry the light
// values for clients that drop <style>.
const L = { bg: "#f6f3ee", surface: "#ffffff", fg: "#1a1815", muted: "#4f4a43", subtle: "#655f56", line: "#e3ded5", accentText: "#985910", accentSurface: "#fbefdc", raised: "#ffffff", primary: "#e39a3b", onPrimary: "#1a1206" };
const DARK_CSS = `@media (prefers-color-scheme: dark){
.bg{background:#141311!important}.card{background:#1b1a17!important;border-color:#2b2925!important}
.fg{color:#ece7de!important}.muted{color:#b5aea3!important}.subtle{color:#9a9388!important}
.row{border-color:#2b2925!important}.tc{background:#2a2114!important;color:#e8a54b!important}
.whole{background:#24221e!important;color:#9a9388!important}.wm{background:#ece7de!important}.cta{background:#e8a54b!important;color:#1a1206!important}}`;

// The wordmark's four meter bars (the third amber), as inline blocks most clients render.
const bar = (h: number, c: string) =>
  `<span class="${c === L.primary ? "" : "wm"}" style="display:inline-block;width:3px;height:${h}px;margin-right:2px;border-radius:2px;background:${c};vertical-align:middle"></span>`;
const WORDMARK = `${bar(7, L.fg)}${bar(16, L.fg)}${bar(11, L.primary)}${bar(5, L.fg)}&nbsp;`;

/** Renders the "client commented" email for one group. `songUrl` is the old song page, which redirects to the track on its project page (sign-in needed, #246). */
export function renderClientCommentEmail(group: Pick<EmailGroup, "song_title" | "studio" | "comments">, songUrl: string): RenderedEmail {
  const song = group.song_title ?? "Your song";
  const studio = group.studio ?? "your studio";
  const comments = group.comments.toSorted(emailOrder);
  const one = comments.length === 1;
  const subject = emailSubject(song, comments);
  const heading = one ? `${comments[0].author_name} commented on ${song}` : `${comments.length} new comments on ${song}`;
  const from = one ? null : `From ${joinNames(group.comments.toSorted((a, b) => a.created_at.localeCompare(b.created_at)).map((c) => c.author_name))}`;
  const footer = [
    `You're getting this because you're a member of ${studio} on Mixdown.`,
    "Email settings are coming. Until then, every client comment is emailed, at most once per 10 minutes per song.",
  ];
  const signIn = "You'll be asked to sign in. Reply in Mixdown; replies to this email aren't read.";

  const text = [
    subject,
    "",
    ...comments.flatMap((c) => [`v${c.version_number} · ${where(c)} · ${c.author_name}`, cutBody(c.body), ""]),
    `Open ${song} (sign-in needed):`,
    songUrl,
    "",
    ...footer,
  ].join("\n");

  const first = comments[0];
  const preview = first ? `v${first.version_number} ${where(first)} ${cutBody(first.body).slice(0, 120)}` : "";
  const e = escapeHtml;
  const rows = comments
    .map(
      (c) => `<tr><td class="row" style="padding:12px 0;border-top:1px solid ${L.line}">
<div style="font-size:12px;line-height:16px;margin-bottom:4px">
<span class="subtle" style="font-family:ui-monospace,Menlo,monospace;color:${L.subtle}">v${c.version_number}</span>&nbsp;
${c.at_ms === null
  ? `<span class="whole" style="background:#ede9e2;color:${L.subtle};padding:1px 6px;border-radius:2px;font-weight:500">Whole mix</span>`
  : `<span class="tc" style="background:${L.accentSurface};color:${L.accentText};padding:1px 6px;border-radius:2px;font-family:ui-monospace,Menlo,monospace;font-weight:500">${formatTimecode(c.at_ms)}</span>`}&nbsp;
<span class="fg" style="color:${L.fg};font-weight:500;font-size:14px">${e(c.author_name)}</span></div>
<div class="fg" style="color:${L.fg};font-size:15px;line-height:22px;white-space:pre-wrap">${e(cutBody(c.body))}</div></td></tr>`,
    )
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${e(subject)}</title><style>${DARK_CSS}</style></head>
<body class="bg" style="margin:0;padding:0;background:${L.bg};font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${e(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${L.bg}"><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td class="fg" style="padding:0 0 16px;font-size:18px;font-weight:600;color:${L.fg}">${WORDMARK}Mixdown</td></tr>
<tr><td class="card" style="background:${L.surface};border:1px solid ${L.line};border-radius:10px;padding:20px">
<div class="fg" style="font-size:18px;line-height:26px;font-weight:600;color:${L.fg}">${e(heading)}</div>
${from ? `<div class="subtle" style="font-size:13px;color:${L.subtle};margin-top:2px">${e(from)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${rows}</table>
<div style="margin-top:16px"><a class="cta" href="${e(songUrl)}" style="display:inline-block;background:${L.primary};color:${L.onPrimary};text-decoration:none;font-weight:500;font-size:14px;padding:10px 16px;border-radius:6px">Open ${e(song)}</a></div>
<div class="subtle" style="font-size:12px;line-height:16px;color:${L.subtle};margin-top:8px">${e(signIn)}</div>
</td></tr>
<tr><td class="subtle" style="padding:16px 4px 0;font-size:12px;line-height:18px;color:${L.subtle}">${footer.map(e).join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

/** The sender's deadline (ADR 0014): no send starts later than 4 minutes after the claim, inside its 5-minute lease. */
export const SEND_DEADLINE_MS = 4 * 60 * 1000;
export function mayStartSend(claimedAt: number, now: number): boolean {
  return now - claimedAt < SEND_DEADLINE_MS;
}
