// Notification email content (ADR 0014, #116, approved mockup). Pure functions: no secrets, no I/O, so the unit tests
// in apps/web/unit/ cover them. Every client-written value (comment text, author name, track title, studio name) is
// HTML-escaped, and the only link is built from the track id. No audio or share links (#116).

import { formatCommentTime } from "./comment-rules";
import { trackNumber } from "./project-rules";
import { arrivedPhrase } from "./review-rules";
import { senderName } from "./version-email-rules";
import { formatSize } from "./delivery-file-rules";

export const MAX_EMAIL_BODY = 500;

export type EmailComment = {
  version_number: number;
  at_ms: number | null;
  /** A range's end (#139); missing from rows queued before it. */
  end_ms?: number | null;
  body: string;
  author_name: string;
  created_at: string;
  /** What a reply answers (#266): its parent's name and time; null or missing for a top-level comment. */
  reply_to?: { author_name: string; at_ms: number | null; end_ms: number | null } | null;
};

/** Where a comment sits: its own time, or for a reply its parent's (#266: a reply has no time of its own). */
const place = (c: EmailComment) => (c.reply_to ? { at: c.reply_to.at_ms, end: c.reply_to.end_ms } : { at: c.at_ms, end: c.end_ms ?? null });

/** One verdict of a review email (#171), numbered as on the project page, with the open (unresolved, by anyone)
 * comments on the reviewed version (#292): they say what should change. */
export type EmailVerdict = {
  n: number;
  track_id: string;
  title: string;
  version_number: number;
  verdict: "approve" | "request_changes";
  open_comments: number;
};
/** One track of an "all approved" email: its current version, that version's open comments (#931) and its counting approval. */
export type EmailTrack = {
  n: number;
  track_id: string;
  title: string;
  version_number: number;
  open_comments: number;
  approved_by: string | null;
  recorder: string | null;
};
/** The review an email is about (email_review_payload). `recorder` is set when a member recorded it for the client. */
export type EmailReview = {
  display_name: string;
  note: string | null;
  created_at: string;
  recorder: string | null;
  arrived_via: string | null;
  track_count: number;
  verdicts: EmailVerdict[];
  tracks: EmailTrack[] | null;
};

/** One track's new version in a version email (#286): the newest per track, numbered as on the project page. */
export type EmailVersion = {
  n: number;
  track_id: string;
  title: string;
  version_number: number;
  name: string;
  uploader: string;
  created_at: string;
};

/**
 * One claimed group from email_claim_batch: one email to one recipient, about one track (client_commented) or one
 * review of a project (review_submitted, project_approved), a client's payment claim (payment_claimed, #728), or the
 * approvals withdrawn on a project (approval_withdrawn, #349).
 */
export type EmailGroup = {
  send_id: string;
  claim_id: string;
  kind: string;
  recipient_user_id: string | null;
  to: string | null;
  track_id: string | null;
  track_title: string | null;
  project_id: string | null;
  project_title: string | null;
  studio: string | null;
  outbox_ids: string[];
  comments: EmailComment[];
  review: EmailReview | null;
  /** version_uploaded only (#286). */
  versions?: EmailVersion[] | null;
  /** A client's version email (#262): the live review link's token and the address's unsubscribe token. */
  client?: boolean;
  review_token?: string | null;
  unsubscribe_token?: string | null;
  /** files_released only (#456): the active delivery as it was at send time. */
  files?: EmailFiles | null;
  /** payment_claimed only (#728): the client who says they've paid; null when they never gave a name. */
  claim?: EmailPaymentClaim | null;
  /** approval_withdrawn only (#349). */
  withdrawal?: EmailWithdrawal | null;
};

/** One withdrawn approval (#349): whose, of which version, and the member who withdrew it (null: the client did). */
export type EmailWithdrawnItem = { n: number; title: string; version_number: number; client: string; withdrawn_by: string | null };
/** The withdrawals an email is about (email_withdrawal_payload). `no_longer_approved`: they ended an "all approved" state. */
export type EmailWithdrawal = { no_longer_approved: boolean; items: EmailWithdrawnItem[] };

export type EmailPaymentClaim = { name: string | null };

/** One item of a files email (#456): a track and its delivered file, or an extra file (#358). */
export type EmailFileItem = { kind: "version" | "file"; position: number; track_title: string | null; file_name: string };
/** The delivery a files email is about (email_files_payload): ready to download (`paid`) or once paid; an update. */
export type EmailFiles = { delivery_id: string; paid: boolean; updated: boolean; total_bytes: number; items: EmailFileItem[] };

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

/**
 * The app's order (#116): whole-mix comments first, then by version and timecode, then oldest first. A reply sorts at
 * its parent's time (#266).
 */
export function emailOrder(a: EmailComment, b: EmailComment): number {
  const pa = place(a).at;
  const pb = place(b).at;
  if ((pa === null) !== (pb === null)) return pa === null ? -1 : 1;
  if (a.version_number !== b.version_number) return a.version_number - b.version_number;
  if (pa !== pb) return (pa ?? 0) - (pb ?? 0);
  return a.created_at.localeCompare(b.created_at);
}

/** A comment's time: `0:42`, or `0:42–0:58` for a range (#139); a reply's is its parent's. Null for the whole mix. */
const time = (c: EmailComment) => {
  const { at, end } = place(c);
  return at === null ? null : formatCommentTime(at, end);
};
/** "0:42", "Whole mix", or for a reply "Reply to J.M. at 0:42" (#266). */
const where = (c: EmailComment) => {
  const t = time(c);
  if (c.reply_to) return `Reply to ${c.reply_to.author_name} ${t === null ? "on the whole mix" : `at ${t}`}`;
  return t ?? "Whole mix";
};

/**
 * The subject line: "{track}: N new comments from {names}", or for one, "{track}: {name} commented at 0:42", or
 * "{track}: {name} replied to J.M. at 0:42" (#266).
 */
export function emailSubject(track: string, comments: EmailComment[]): string {
  if (comments.length === 1) {
    const c = comments[0];
    const t = time(c);
    const at = t === null ? "on the whole mix" : `at ${t}`;
    return c.reply_to
      ? `${track}: ${c.author_name} replied to ${c.reply_to.author_name} ${at}`
      : `${track}: ${c.author_name} commented ${at}`;
  }
  return `${track}: ${comments.length} new comments from ${joinNames(comments.map((c) => c.author_name))}`;
}

// Control room colours (docs/design-system.md), light by default with a dark variant. Inline styles carry the light
// values for clients that drop <style>.
const L = {
  bg: "#f6f3ee", surface: "#ffffff", fg: "#1a1815", muted: "#4f4a43", subtle: "#655f56", line: "#e3ded5", accentText: "#985910",
  accentSurface: "#fbefdc", accentLine: "#ecc78f", raised: "#ffffff", primary: "#e39a3b", onPrimary: "#1a1206",
  okText: "#245a3c", okSurface: "#e6f2ea", okLine: "#a9d3b8", badText: "#8c1d17", badSurface: "#fbeae7",
};
const DARK_CSS = `@media (prefers-color-scheme: dark){
.bg{background:#141311!important}.card{background:#1b1a17!important;border-color:#2b2925!important}
.fg{color:#ece7de!important}.muted{color:#b5aea3!important}.subtle{color:#9a9388!important}
.row{border-color:#2b2925!important}.tc{background:#2a2114!important;color:#e8a54b!important}
.whole{background:#24221e!important;color:#9a9388!important}.wm{background:#ece7de!important}.cta{background:#e8a54b!important;color:#1a1206!important}
.ok{background:#15241b!important;color:#9fd4b3!important;border-color:#2f5c42!important}.bad{background:#2c1714!important;color:#f7a99c!important}
.quote{border-color:#3a3732!important}.lead{border-color:#5c4321!important}}`;

// The wordmark's four meter bars (the third amber), as inline blocks most clients render.
const bar = (h: number, c: string) =>
  `<span class="${c === L.primary ? "" : "wm"}" style="display:inline-block;width:3px;height:${h}px;margin-right:2px;border-radius:2px;background:${c};vertical-align:middle"></span>`;
const WORDMARK = `${bar(7, L.fg)}${bar(16, L.fg)}${bar(11, L.primary)}${bar(5, L.fg)}&nbsp;`;

/** Renders the "client commented" email for one group. `pageUrl` is the track on its project page (sign-in needed, #246, #417). */
export function renderClientCommentEmail(group: Pick<EmailGroup, "track_title" | "studio" | "comments">, pageUrl: string): RenderedEmail {
  const track = group.track_title ?? "Your track";
  const studio = group.studio ?? "your studio";
  const comments = group.comments.toSorted(emailOrder);
  const one = comments.length === 1;
  const subject = emailSubject(track, comments);
  const heading = !one
    ? `${comments.length} new comments on ${track}`
    : comments[0].reply_to
      ? `${comments[0].author_name} replied to ${comments[0].reply_to.author_name} on ${track}`
      : `${comments[0].author_name} commented on ${track}`;
  const from = one ? null : `From ${joinNames(group.comments.toSorted((a, b) => a.created_at.localeCompare(b.created_at)).map((c) => c.author_name))}`;
  const footer = [
    `You're getting this because you're a member of ${studio} on Mixdown.`,
    "Email settings are coming. Until then, client comments are emailed at most once per 10 minutes per track, or counted in the client's review email.",
  ];
  const signIn = "You'll be asked to sign in. Reply in Mixdown; replies to this email aren't read.";

  const text = [
    subject,
    "",
    ...comments.flatMap((c) => [`v${c.version_number} · ${where(c)} · ${c.author_name}`, cutBody(c.body), ""]),
    `Open ${track} (sign-in needed):`,
    pageUrl,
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
${time(c) === null
  ? `<span class="whole" style="background:#ede9e2;color:${L.subtle};padding:1px 6px;border-radius:2px;font-weight:500">Whole mix</span>`
  : `<span class="tc" style="background:${L.accentSurface};color:${L.accentText};padding:1px 6px;border-radius:2px;font-family:ui-monospace,Menlo,monospace;font-weight:500">${time(c)}</span>`}&nbsp;
${c.reply_to ? `<span class="subtle" style="color:${L.subtle}">Reply to ${e(c.reply_to.author_name)} ·</span>&nbsp;` : ""}<span class="fg" style="color:${L.fg};font-weight:500;font-size:14px">${e(c.author_name)}</span></div>
<div class="fg" style="color:${L.fg};font-size:15px;line-height:22px;white-space:pre-wrap">${e(cutBody(c.body))}</div></td></tr>`,
    )
    .join("");

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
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
<div style="margin-top:16px"><a class="cta" href="${e(pageUrl)}" style="display:inline-block;background:${L.primary};color:${L.onPrimary};text-decoration:none;font-weight:500;font-size:14px;padding:10px 16px;border-radius:6px">Open ${e(track)}</a></div>
<div class="subtle" style="font-size:12px;line-height:16px;color:${L.subtle};margin-top:8px">${e(signIn)}</div>
</td></tr>
<tr><td class="subtle" style="padding:16px 4px 0;font-size:12px;line-height:18px;color:${L.subtle}">${footer.map(e).join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

// ---------------------------------------------------------------------------------------------------------------------
// Review emails (ADR 0020, #171, approved mockups): one per submitted review, or "all approved" when a review leaves
// every track of the project approved. Studio members only; the link is the project page (sign-in needed).

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "approved 2, requested changes on 1", "approved 1", "requested changes on 2", or "left a note". */
export function reviewShort(verdicts: Pick<EmailVerdict, "verdict">[]): string {
  const a = verdicts.filter((v) => v.verdict === "approve").length;
  const c = verdicts.length - a;
  const parts = [a ? `approved ${a}` : null, c ? `requested changes on ${c}` : null].filter(Boolean);
  return parts.length ? parts.join(", ") : "left a note";
}

/** "Approved 2 of 4 tracks, requested changes on 1"; a single says "Approved" / "Requested changes"; else "Left a note". */
export function reviewCountsLine(verdicts: Pick<EmailVerdict, "verdict">[], trackCount: number): string {
  const a = verdicts.filter((v) => v.verdict === "approve").length;
  const c = verdicts.length - a;
  if (!a && !c) return "Left a note";
  if (trackCount === 1) return a ? "Approved" : "Requested changes";
  const first = a ? `Approved ${a} of ${plural(trackCount, "track")}` : `Requested changes on ${c} of ${plural(trackCount, "track")}`;
  return a && c ? `${first}, requested changes on ${c}` : first;
}

/** The subject of a review email: "{project}: J.M. approved 2, requested changes on 1", or for a recorded review
 * "{project}: review recorded for J.M. (approved 2)". */
export function reviewSubject(project: string, r: Pick<EmailReview, "display_name" | "recorder" | "verdicts">): string {
  const short = reviewShort(r.verdicts);
  return r.recorder ? `${project}: review recorded for ${r.display_name} (${short})` : `${project}: ${r.display_name} ${short}`;
}

/** The subject of the "all approved" email: "{project}: all 4 tracks approved", or "{project} is approved" for a single. */
export function approvedSubject(project: string, trackCount: number): string {
  return trackCount > 1 ? `${project}: all ${trackCount} tracks approved` : `${project} is approved`;
}

const e = escapeHtml;
type Tag = EmailVerdict["verdict"] | "withdrawn";
const verdictTag = (v: Tag) =>
  v === "approve"
    ? `<span class="ok" style="background:${L.okSurface};color:${L.okText};padding:1px 7px;border-radius:2px;font-size:12px;font-weight:500;white-space:nowrap">Approved</span>`
    : `<span class="bad" style="background:${L.badSurface};color:${L.badText};padding:1px 7px;border-radius:2px;font-size:12px;font-weight:500;white-space:nowrap">${v === "withdrawn" ? "Approval withdrawn" : "Changes requested"}</span>`;
/** Under a track: "2 open comments · Open Overpass", linking to that track on the project page (#292, #931). */
type Detail = { text: string; link: { label: string; url: string } };
const trackRow = (t: { n: number; title: string; version_number: number }, v: Tag, detail: Detail | null, who: string | null) =>
  `<tr><td class="row" style="padding:10px 0;border-top:1px solid ${L.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:14px;line-height:20px"><span class="subtle" style="font-family:ui-monospace,Menlo,monospace;color:${L.subtle};margin-right:8px">${trackNumber(t.n - 1)}</span><span class="fg" style="color:${L.fg};font-weight:500">${e(t.title)}</span>&nbsp;<span class="subtle" style="font-family:ui-monospace,Menlo,monospace;font-size:12px;color:${L.subtle}">v${t.version_number}</span></td>
<td align="right">${who ? `<span class="subtle" style="font-size:12px;color:${L.subtle};margin-right:6px">${e(who)}</span>` : ""}${verdictTag(v)}</td></tr></table>
${detail ? `<div class="subtle" style="color:${L.subtle};font-size:13px;line-height:20px;margin-top:4px">${e(detail.text)} · <a class="fg" href="${e(detail.link.url)}" style="color:${L.fg};text-decoration:underline">${e(detail.link.label)}</a></div>` : ""}</td></tr>`;

type Shell = {
  subject: string;
  preview: string;
  banner?: string;
  heading: string;
  sub: string;
  noteLabel: string;
  note: string | null;
  rows: string;
  /** The button and its link. A client's code email has neither, on purpose (ADR 0034 point 5). */
  cta?: string;
  url?: string;
  /** A code to type, in place of the button (#434). */
  code?: string;
  footer: string[];
  /** The line under the button; by default the studio's (sign-in, replies). */
  hint?: string;
  /** An Unsubscribe link after the footer's first line (#262). */
  unsubscribe?: string;
  /** A plain paragraph under the heading (the invite's, #733). */
  intro?: string;
  /** A line above the rows, set off by an amber rule (#456's unlock line). */
  lead?: string;
};
const SIGN_IN_HINT = "You'll be asked to sign in. Reply in Mixdown; replies to this email aren't read.";
function shell(x: Shell): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${e(x.subject)}</title><style>${DARK_CSS}</style></head>
<body class="bg" style="margin:0;padding:0;background:${L.bg};font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${e(x.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${L.bg}"><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td class="fg" style="padding:0 0 16px;font-size:18px;font-weight:600;color:${L.fg}">${WORDMARK}Mixdown</td></tr>
<tr><td class="card" style="background:${L.surface};border:1px solid ${L.line};border-radius:10px;padding:20px">
${x.banner ? `<div class="ok" style="background:${L.okSurface};color:${L.okText};border:1px solid ${L.okLine};border-radius:6px;padding:8px 12px;font-size:14px;font-weight:500;margin-bottom:14px">${e(x.banner)}</div>` : ""}
<div class="fg" style="font-size:18px;line-height:26px;font-weight:600;color:${L.fg}">${e(x.heading)}</div>
<div class="subtle" style="font-size:13px;color:${L.subtle};margin-top:2px">${e(x.sub)}</div>
${x.intro ? `<div class="muted" style="font-size:15px;line-height:22px;color:${L.muted};margin-top:14px">${e(x.intro)}</div>` : ""}
${x.note ? `<div class="quote" style="border-left:3px solid ${L.line};padding:2px 0 2px 12px;margin-top:14px"><div class="subtle" style="font-size:12px;color:${L.subtle};margin-bottom:2px">${e(x.noteLabel)}</div><div class="fg" style="font-size:15px;line-height:22px;color:${L.fg};white-space:pre-wrap">${e(cutBody(x.note))}</div></div>` : ""}
${x.lead ? `<div class="lead fg" style="border-left:3px solid ${L.accentLine};padding:2px 0 2px 12px;margin-top:14px;font-size:14px;line-height:20px;color:${L.fg}">${e(x.lead)}</div>` : ""}
${x.rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px">${x.rows}</table>` : ""}
${x.code ? `<div class="fg" style="font-family:ui-monospace,Menlo,monospace;font-size:30px;line-height:40px;font-weight:600;letter-spacing:4px;color:${L.fg};margin-top:14px">${e(x.code)}</div>` : ""}
${x.cta && x.url ? `<div style="margin-top:16px"><a class="cta" href="${e(x.url)}" style="display:inline-block;background:${L.primary};color:${L.onPrimary};text-decoration:none;font-weight:500;font-size:14px;padding:10px 16px;border-radius:6px">${e(x.cta)}</a></div>` : ""}
<div class="subtle" style="font-size:12px;line-height:16px;color:${L.subtle};margin-top:8px">${e(x.hint ?? SIGN_IN_HINT)}</div>
</td></tr>
<tr><td class="subtle" style="padding:16px 4px 0;font-size:12px;line-height:18px;color:${L.subtle}">${x.footer
    .map((line, i) =>
      i === 0 && x.unsubscribe
        ? `${e(line)} <a class="subtle" href="${e(x.unsubscribe)}" style="color:${L.subtle};text-decoration:underline">Unsubscribe</a>`
        : e(line),
    )
    .join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;
}

const memberLine = (studio: string | null) => `You're getting this because you're a member of ${studio ?? "your studio"} on Mixdown.`;
const noteLabelOf = (r: EmailReview) => (r.recorder ? `${r.display_name}'s note (recorded by ${r.recorder})` : `${r.display_name}'s note`);
/** A track on the project page (`?track=` selects it, #246), by default at its comments. */
export const trackUrl = (projectUrl: string, trackId: string, fragment: string = "#comments") =>
  `${projectUrl}${projectUrl.includes("?") ? "&" : "?"}track=${encodeURIComponent(trackId)}${fragment}`;
const openLine = (n: number) => (n === 0 ? "No open comments" : `${n} open ${n === 1 ? "comment" : "comments"}`);
const commentsDetail = (t: { track_id: string; title: string; open_comments: number }, projectUrl: string): Detail => ({
  text: openLine(t.open_comments),
  link: { label: `Open ${t.title}`, url: trackUrl(projectUrl, t.track_id) },
});
/** A change request always says how many comments are open (#292); an approved track only when there are some (#931). */
const detailOf = (v: EmailVerdict, projectUrl: string): Detail | null =>
  v.verdict === "request_changes" || v.open_comments > 0 ? commentsDetail(v, projectUrl) : null;
const verdictText = (v: EmailVerdict, projectUrl: string) => {
  const d = detailOf(v, projectUrl);
  return [
    `${trackNumber(v.n - 1)} ${v.title} v${v.version_number} · ${v.verdict === "approve" ? "Approved" : "Changes requested"}`,
    ...(d ? [`${d.text}: ${d.link.url}`] : []),
  ];
};

/** One submitted (or recorded) review, to a studio member. `projectUrl` is the project page (sign-in needed). */
export function renderReviewEmail(group: Pick<EmailGroup, "project_title" | "studio"> & { review: EmailReview }, projectUrl: string): RenderedEmail {
  const project = group.project_title ?? "Your project";
  const r = group.review;
  const verdicts = r.verdicts.toSorted((a, b) => a.n - b.n);
  const subject = reviewSubject(project, r);
  const heading = r.recorder ? `${r.recorder} recorded a review from ${r.display_name}` : `${r.display_name} reviewed ${project}`;
  const via = r.recorder ? arrivedPhrase(r.arrived_via) : null;
  const sub = [reviewCountsLine(verdicts, r.track_count), via].filter(Boolean).join(" · ");
  const footer = [
    memberLine(group.studio),
    `Email settings are coming. Until then, every client review is emailed as it's submitted.${r.recorder ? " Reviews you record yourself aren't emailed to you." : ""}`,
  ];
  const text = [
    subject,
    "",
    heading,
    sub,
    ...(r.note ? ["", `${noteLabelOf(r)}:`, cutBody(r.note)] : []),
    "",
    ...verdicts.flatMap((v) => [...verdictText(v, projectUrl), ""]),
    `Open ${project} (sign-in needed):`,
    projectUrl,
    "",
    ...footer,
  ].join("\n");
  const html = shell({
    subject,
    preview: r.note ? cutBody(r.note).slice(0, 120) : sub,
    heading,
    sub,
    noteLabel: noteLabelOf(r),
    note: r.note,
    rows: verdicts.map((v) => trackRow(v, v.verdict, detailOf(v, projectUrl), null)).join(""),
    cta: `Open ${project}`,
    url: projectUrl,
    footer,
  });
  return { subject, text, html };
}

/** "Every track approved", sent once per transition (#171), to every member. Carries the completing review's note. */
export function renderProjectApprovedEmail(group: Pick<EmailGroup, "project_title" | "studio"> & { review: EmailReview }, projectUrl: string): RenderedEmail {
  const project = group.project_title ?? "Your project";
  const r = group.review;
  const tracks = (r.tracks ?? []).toSorted((a, b) => a.n - b.n);
  const count = tracks.length || r.track_count;
  const subject = approvedSubject(project, count);
  const banner = count > 1 ? `All ${count} tracks approved` : "Approved";
  const heading = `${project} is approved`;
  const sub = `The last approval came from ${r.display_name}${r.recorder ? `, recorded by ${r.recorder}` : ""}`;
  const who = (t: EmailTrack) => [t.approved_by, t.recorder && `recorded by ${t.recorder}`].filter(Boolean).join(" · ") || null;
  // "Approved wins": the review that completed approval may also have asked for changes on an approved track.
  const changes = r.verdicts.filter((v) => v.verdict === "request_changes").toSorted((a, b) => a.n - b.n);
  // A track the review also asked for changes on has its comments counted there, not twice.
  const trackDetail = (t: EmailTrack) =>
    t.open_comments > 0 && !changes.some((v) => v.track_id === t.track_id) ? commentsDetail(t, projectUrl) : null;
  const changesHeading = `${r.display_name} also requested changes`;
  const footer = [memberLine(group.studio), "If a track gets a new mix, it needs approving again. We'll email you again once every track is approved."];
  const text = [
    subject,
    "",
    heading,
    sub,
    ...(r.note ? ["", `${noteLabelOf(r)}:`, cutBody(r.note)] : []),
    "",
    ...tracks.flatMap((t) => {
      const d = trackDetail(t);
      return [
        `${trackNumber(t.n - 1)} ${t.title} v${t.version_number} · Approved${who(t) ? ` by ${who(t)}` : ""}`,
        ...(d ? [`${d.text}: ${d.link.url}`] : []),
      ];
    }),
    "",
    ...(changes.length ? [`${changesHeading}:`, ...changes.flatMap((v) => [...verdictText(v, projectUrl), ""])] : []),
    `Open ${project} (sign-in needed):`,
    projectUrl,
    "",
    ...footer,
  ].join("\n");
  const html = shell({
    subject,
    preview: banner,
    banner,
    heading,
    sub,
    noteLabel: noteLabelOf(r),
    note: r.note,
    rows:
      tracks.map((t) => trackRow(t, "approve", trackDetail(t), who(t))).join("") +
      (changes.length
        ? `<tr><td class="fg" style="padding:16px 0 4px;font-size:14px;font-weight:600;color:${L.fg}">${e(changesHeading)}</td></tr>` +
          changes.map((v) => trackRow(v, v.verdict, detailOf(v, projectUrl), null)).join("")
        : ""),
    cta: `Open ${project}`,
    url: projectUrl,
    footer,
  });
  return { subject, text, html };
}

// ---------------------------------------------------------------------------------------------------------------------
// Version emails (#286, ADR 0014 point 9, approved mockup 286-email): one per studio member and project, to everyone
// but the uploader, once uploads to the project stop for 10 minutes. The link is the project page (sign-in needed).

/** The uploaders in the order they first uploaded: "K.L." or "K.L. and D.M.". */
export function uploaderNames(versions: Pick<EmailVersion, "uploader" | "created_at">[]): string {
  return joinNames(versions.toSorted((a, b) => a.created_at.localeCompare(b.created_at)).map((v) => v.uploader));
}

/** "{project}: 3 new versions from K.L.", or for one, "{project}: K.L. uploaded v4 of Headlights" (a first version:
 * "{project}: K.L. added a new track, Coastline"). */
export function versionSubject(project: string, versions: EmailVersion[]): string {
  if (versions.length === 1) return `${project}: ${oneVersionHeading(versions[0])}`;
  return `${project}: ${versions.length} new versions from ${uploaderNames(versions)}`;
}

const oneVersionHeading = (v: EmailVersion) =>
  v.version_number === 1 ? `${v.uploader} added a new track, ${v.title}` : `${v.uploader} uploaded v${v.version_number} of ${v.title}`;
/** "v4 · Vocal up", or "v1 · New track" for a track's first version (its name is only the file name). */
export const versionLabel = (v: Pick<EmailVersion, "version_number" | "name">) =>
  v.version_number === 1 ? "v1 · New track" : `v${v.version_number} · ${v.name}`;

const versionRow = (v: EmailVersion) =>
  `<tr><td class="row" style="padding:10px 0;border-top:1px solid ${L.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:14px;line-height:20px"><span class="subtle" style="font-family:ui-monospace,Menlo,monospace;color:${L.subtle};margin-right:8px">${trackNumber(v.n - 1)}</span><span class="fg" style="color:${L.fg};font-weight:500">${e(v.title)}</span>&nbsp;<span class="subtle" style="font-family:ui-monospace,Menlo,monospace;font-size:12px;color:${L.subtle}">v${v.version_number}</span>${v.version_number === 1 ? "" : `<span class="muted" style="color:${L.muted};font-size:13px"> · ${e(v.name)}</span>`}</td>
<td align="right">${v.version_number === 1 ? `<span class="tc" style="background:${L.accentSurface};color:${L.accentText};padding:1px 7px;border-radius:2px;font-size:12px;font-weight:500;white-space:nowrap">New track</span>` : ""}</td></tr></table></td></tr>`;

/** New versions in one project, to a studio member who didn't upload them. `projectUrl` is the project page. */
export function renderVersionEmail(group: Pick<EmailGroup, "project_title" | "studio"> & { versions: EmailVersion[] }, projectUrl: string): RenderedEmail {
  const project = group.project_title ?? "Your project";
  const versions = group.versions.toSorted((a, b) => a.n - b.n);
  const one = versions.length === 1 ? versions[0] : null;
  const subject = versionSubject(project, versions);
  const heading = one ? oneVersionHeading(one) : `${versions.length} new versions in ${project}`;
  const sub = one ? project : `Uploaded by ${uploaderNames(versions)}`;
  const url = one ? trackUrl(projectUrl, one.track_id, "") : projectUrl;
  const cta = `Open ${one ? one.title : project}`;
  const footer = [
    memberLine(group.studio),
    "Email settings are coming. Until then, new versions are emailed to the studio once uploads to a project stop for 10 minutes.",
  ];
  const text = [
    heading,
    sub,
    "",
    ...versions.map((v) => `${trackNumber(v.n - 1)} ${v.title}  ${versionLabel(v)}`),
    "",
    `${cta} (sign-in needed):`,
    url,
    "",
    ...footer,
  ].join("\n");
  const html = shell({
    subject,
    preview: versions.map((v) => `${v.title} v${v.version_number}`).join(", ").slice(0, 120),
    heading,
    sub,
    noteLabel: "",
    note: null,
    rows: versions.map(versionRow).join(""),
    cta,
    url,
    footer,
  });
  return { subject, text, html };
}

const senderOf = senderName;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "New mixes of Night drive from Northside Studio", or "New mix of Headlights from …" for one version. */
export function clientVersionSubject(project: string, studio: string | null, versions: Pick<EmailVersion, "title">[]): string {
  const what = versions.length === 1 ? `New mix of ${versions[0].title}` : `New mixes of ${project}`;
  return `${what} from ${senderOf(studio)}`;
}

/**
 * New versions in one project, to a client who asked for them (#262, ADR 0014 point 10, approved mockup 262-email).
 * No uploader name and no time (RG, 2026-12-02). The button is the client's live review link (`reviewUrl`), the only way
 * in; `unsubscribeUrl` is the page with the Unsubscribe button.
 */
export function renderClientVersionEmail(
  group: Pick<EmailGroup, "project_title" | "studio"> & { versions: EmailVersion[] },
  reviewUrl: string,
  unsubscribeUrl: string,
): RenderedEmail {
  const project = group.project_title ?? "Your project";
  const versions = group.versions.toSorted((a, b) => a.n - b.n);
  const sender = senderOf(group.studio);
  const subject = clientVersionSubject(project, group.studio, versions);
  const heading = versions.length === 1 ? `A new mix of ${versions[0].title} is ready` : `New mixes of ${project} are ready`;
  const sub = `From ${group.studio ?? "your engineer"}`;
  const cta = "Listen and review";
  const hint = `This button opens the review link ${sender} shared with you. Anyone with this email can open it, so forward it only to people who should listen. Replies to this email aren't read.`;
  const footer = [`You asked for an email when there's a new version of ${project}.`, "Mixdown sends review links for recording studios."];
  const text = [
    heading,
    sub,
    "",
    ...versions.map((v) => `${trackNumber(v.n - 1)} ${v.title}  ${versionLabel(v)}`),
    "",
    `${cta}: ${reviewUrl}`,
    `${capital(`this is the review link ${sender} shared with you.`)} Anyone with this email can open it, so forward it only to people who should listen.`,
    "Replies to this email aren't read.",
    "",
    "--",
    footer[0],
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");
  const html = shell({
    subject,
    preview: versions.map((v) => `${v.title} v${v.version_number}`).join(", ").slice(0, 120),
    heading,
    sub,
    noteLabel: "",
    note: null,
    rows: versions.map(versionRow).join(""),
    cta,
    url: reviewUrl,
    footer,
    hint,
    unsubscribe: unsubscribeUrl,
  });
  return { subject, text, html };
}

/**
 * The files email's subject, which is also its heading (#456, ADR 0014 point 12, approved mockup 456-subjects):
 * "Your files for {project} are ready", "…are ready once paid", or "Updated files for {project} are ready (once paid)"
 * when an earlier delivery's files email went to this address.
 */
export function filesSubject(project: string, f: Pick<EmailFiles, "paid" | "updated">): string {
  return `${f.updated ? "Updated files" : "Your files"} for ${project} are ready${f.paid ? "" : " once paid"}`;
}

/** "5 tracks and 2 extra files, 30 MB", "1 track, 5.5 MB", or "2 extra files, 3 MB". */
export function filesCountLine(f: Pick<EmailFiles, "items" | "total_bytes">): string {
  const tracks = f.items.filter((i) => i.kind === "version").length;
  const extras = f.items.length - tracks;
  const parts = [tracks ? plural(tracks, "track", "tracks") : "", extras ? plural(extras, "extra file", "extra files") : ""].filter(Boolean);
  return `${parts.join(" and ")}, ${formatSize(f.total_bytes)}`;
}

/** The unpaid line, in #583's locked words: no amount, no payment details (Mixdown takes no money, ADR 0025). */
export const filesUnlockLine = (studio: string | null) => `The files unlock once ${studio ?? "your engineer"} marks your payment as received.`;

const FILE_ICON = (c: string) =>
  `<span style="display:inline-block;width:8px;height:11px;border:1.3px solid ${c};border-radius:1px 4px 1px 1px;margin:0 14px 0 3px;vertical-align:-1px"></span>`;
const filesRow = (i: EmailFileItem, n: number) =>
  i.kind === "version"
    ? `<tr><td class="row" style="padding:10px 0;border-top:1px solid ${L.line};font-size:14px;line-height:20px"><span class="subtle" style="font-family:ui-monospace,Menlo,monospace;color:${L.subtle};margin-right:8px">${trackNumber(n)}</span><span class="fg" style="color:${L.fg};font-weight:500">${e(i.track_title ?? "")}</span><div class="subtle" style="font-family:ui-monospace,Menlo,monospace;font-size:12px;line-height:16px;color:${L.subtle};margin:2px 0 0 26px;word-break:break-all">${e(i.file_name)}</div></td></tr>`
    : `<tr><td class="row" style="padding:10px 0;border-top:1px solid ${L.line};font-size:13px;line-height:20px">${FILE_ICON(L.subtle)}<span class="fg" style="font-family:ui-monospace,Menlo,monospace;color:${L.fg};word-break:break-all">${e(i.file_name)}</span></td></tr>`;

/**
 * Files are ready (#456, ADR 0014 point 12, approved mockups 456-*): to a client who asked for emails. The count and
 * total size, each track with the file being delivered, then the extra files by name; no download links (signed URLs
 * expire, and every download is checked and logged). The button is the live review link; `unsubscribeUrl` is the page
 * with the Unsubscribe button.
 */
export function renderClientFilesEmail(
  group: Pick<EmailGroup, "project_title" | "studio"> & { files: EmailFiles },
  reviewUrl: string,
  unsubscribeUrl: string,
): RenderedEmail {
  const project = group.project_title ?? "your project";
  const f = group.files;
  const items = f.items.toSorted((a, b) => a.position - b.position);
  const tracks = items.filter((i) => i.kind === "version");
  const extras = items.filter((i) => i.kind === "file");
  const sender = senderOf(group.studio);
  const subject = filesSubject(project, f);
  const sub = `From ${group.studio ?? "your engineer"} · ${filesCountLine(f)}`;
  const lead = f.paid ? undefined : filesUnlockLine(group.studio);
  const cta = "Open your files";
  const hint = `This button opens the review link ${sender} shared with you, where you can download each file. Anyone with this email can open it, so forward it only to people who should have the files. Replies to this email aren't read.`;
  const footer = [`You asked for emails about ${project}.`, "Mixdown sends review links for recording studios."];
  const width = Math.max(0, ...tracks.map((t) => (t.track_title ?? "").length));
  const text = [
    subject,
    sub,
    "",
    ...(lead ? [lead, ""] : []),
    ...tracks.map((t, i) => `${trackNumber(i)} ${(t.track_title ?? "").padEnd(width)}  ${t.file_name}`),
    ...(extras.length ? [`Extra files: ${extras.map((x) => x.file_name).join(", ")}`] : []),
    "",
    `${cta}: ${reviewUrl}`,
    `${capital(`this is the review link ${sender} shared with you,`)} where you can download each file. Anyone with this email can open it, so forward it only to people who should have the files.`,
    "Replies to this email aren't read.",
    "",
    "--",
    footer[0],
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");
  const html = shell({
    subject,
    preview: lead ?? items.map((i) => i.file_name).join(", ").slice(0, 120),
    heading: subject,
    sub,
    noteLabel: "",
    note: null,
    lead,
    rows: [...tracks.map((t, i) => filesRow(t, i)), ...extras.map((x) => filesRow(x, 0))].join(""),
    cta,
    url: reviewUrl,
    footer,
    hint,
    unsubscribe: unsubscribeUrl,
  });
  return { subject, text, html };
}

/** "J.M. says they've paid for Night drive", or "Your client says…" (#728, ADR 0014 point 13): subject and heading. */
export function paymentClaimedSubject(project: string, claim: EmailPaymentClaim): string {
  return `${claim.name ?? "Your client"} says they've paid for ${project}`;
}

/**
 * A client says they've paid (#728, ADR 0014 point 13): to each studio member. The files stay locked; the button is the
 * Delivery page, behind sign-in, where Mark as paid is. No amount and no share link.
 */
export function renderPaymentClaimedEmail(group: Pick<EmailGroup, "project_title" | "studio"> & { claim: EmailPaymentClaim }, deliveryUrl: string): RenderedEmail {
  const subject = paymentClaimedSubject(group.project_title ?? "your project", group.claim);
  const sub = "The files are still locked.";
  const lead = "Check that the money is in, then mark the delivery paid. The files unlock for your client then.";
  const cta = "Open the delivery";
  const footer = [memberLine(group.studio), "Mixdown doesn't handle the payment, so it can't check it for you."];
  const text = [subject, sub, "", lead, "", `${cta}: ${deliveryUrl}`, SIGN_IN_HINT, "", "--", ...footer].join("\n");
  const html = shell({ subject, preview: `${sub} ${lead}`, heading: subject, sub, noteLabel: "", note: null, lead, rows: "", cta, url: deliveryUrl, footer });
  return { subject, text, html };
}

/** "J.M. withdrew approval of Headlights", "J.M. withdrew 2 approvals", or, for several clients or a member's own,
 * "2 approvals withdrawn" / "J.M.'s approval of Headlights was withdrawn". */
export function withdrawalLine(items: EmailWithdrawnItem[]): string {
  const [first] = items;
  const byOneClient = items.every((i) => i.client === first.client && i.withdrawn_by === null);
  if (items.length === 1) return byOneClient ? `${first.client} withdrew approval of ${first.title}` : `${first.client}'s approval of ${first.title} was withdrawn`;
  return byOneClient ? `${first.client} withdrew ${items.length} approvals` : `${items.length} approvals withdrawn`;
}

/**
 * Withdrawn approvals (#349, ADR 0014 point 14): to each studio member but the one who withdrew them. The amber line
 * says when they ended an "all approved" state. No time of day: we don't know the reader's time zone.
 */
export function renderWithdrawalEmail(group: Pick<EmailGroup, "project_title" | "studio"> & { withdrawal: EmailWithdrawal }, projectUrl: string): RenderedEmail {
  const project = group.project_title ?? "Your project";
  const { items, no_longer_approved } = group.withdrawal;
  const heading = withdrawalLine(items);
  const subject = `${project}: ${heading}`;
  const lead = no_longer_approved ? `${project} is no longer fully approved. Check with your client before you deliver or invoice.` : undefined;
  const who = (i: EmailWithdrawnItem) => (i.withdrawn_by ? `${i.client} · withdrawn by ${i.withdrawn_by}` : i.client);
  const cta = `Open ${project}`;
  const footer = [memberLine(group.studio), "Approvals you withdraw yourself aren't emailed to you."];
  const text = [
    subject,
    "",
    ...(lead ? [lead, ""] : []),
    ...items.map((i) => `${trackNumber(i.n - 1)} ${i.title} v${i.version_number} · Approval withdrawn · ${who(i)}`),
    "",
    `${cta}: ${projectUrl}`,
    SIGN_IN_HINT,
    "",
    "--",
    ...footer,
  ].join("\n");
  const html = shell({
    subject,
    preview: lead ?? heading,
    heading,
    sub: project,
    noteLabel: "",
    note: null,
    lead,
    rows: items.map((i) => trackRow(i, "withdrawn", null, who(i))).join(""),
    cta,
    url: projectUrl,
    footer,
  });
  return { subject, text, html };
}

/** The sender's deadline (ADR 0014): no send starts later than 4 minutes after the claim, inside its 5-minute lease. */
export const SEND_DEADLINE_MS = 4 * 60 * 1000;
export function mayStartSend(claimedAt: number, now: number): boolean {
  return now - claimedAt < SEND_DEADLINE_MS;
}

// ---------------------------------------------------------------------------------------------------------------------
// The sign-in email, which is also the invite (#733, design from spike #537). Sent for Supabase Auth (ADR 0035, #976).

/**
 * The email with a sign-in link. `invite`: the person's first one, from `npm run invite`. Its words are also in
 * supabase/templates/magic_link.html, which previews send; a unit test keeps the two the same.
 */
export function renderSignInEmail({ email, invite }: { email: string; invite: boolean }, url: string): RenderedEmail {
  const subject = invite ? "Ryan invited you to the Mixdown beta" : "Your Mixdown sign-in link";
  const heading = invite ? "You're invited to the Mixdown beta" : "Sign in to Mixdown";
  const sub = invite ? "From Ryan, who runs Mixdown" : `For ${email}`;
  const intro = invite
    ? `Mixdown is where you send mixes to clients, get comments at the exact moment, and get every track approved. Your account for ${email} is ready: no password, just this button.`
    : undefined;
  const works = (what: string) =>
    `The ${what} works once, within an hour, on any device.${invite ? " After that, get a new link at mixdown.audio/login with this address." : ""}`;
  const footer = invite
    ? ["You're getting this because Ryan invited this address to the Mixdown private beta.", "Not expecting it? Ignore it: nothing happens until you sign in."]
    : ["Didn't ask for this? Ignore it: nobody can sign in without this email."];
  const text = [heading, sub, "", ...(intro ? [intro.replace("this button", "this link"), ""] : []), "Sign in to Mixdown:", url, "", works("link"), "", ...footer].join("\n");
  const html = shell({ subject, preview: sub, heading, sub, intro, noteLabel: "", note: null, rows: "", cta: "Sign in to Mixdown", url, hint: works("button"), footer });
  return { subject, text, html };
}

/**
 * The code that registers a client or signs them in (#434, ADR 0034 points 5 to 7). One email for both, as the page
 * doesn't say which it is. No link: a link would confirm the address for whoever asked, in whichever browser it opened.
 * Its words are also in supabase/templates/email_change.html; a unit test keeps the two the same.
 */
export function renderCodeEmail(code: string): RenderedEmail {
  const subject = "Your Mixdown code";
  const sub = "Type it on the page where you asked for it.";
  const hint = "It works once, for an hour. Mixdown never asks for it by phone or message, so don't pass it on.";
  const footer = ["Didn't ask for this? Ignore it: nobody can use your address without this code."];
  const text = [subject, sub, "", code, "", hint, "", ...footer].join("\n");
  const html = shell({ subject, preview: sub, heading: subject, sub, noteLabel: "", note: null, rows: "", code, hint, footer });
  return { subject, text, html };
}
