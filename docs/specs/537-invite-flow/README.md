# Flow review: the invite and first sign-in (#537)

- Date: 2026-12-19 (Sprint 18, epic #799). Spike: write-up and mockups, no app code.
- Status: **approved**. All four as recommended: home page **B**, first sign-in **B**, the invite email and replies as
  drawn (RG, card 2026-12-19 21:22 UTC).
- Flow: `npm run invite` → (no email today) → the home page → `/login` → the sign-in email → `/auth/callback` → the
  first pages a new engineer sees (`/projects`, `/profile`). Part of #536 (critical flows before the private beta,
  #145); first slice of #153 phase 1.
- Also the sprint's one mockup pass (epic #799, heavy item 2): the invite email (**#733**), the Terms step at first
  sign-in (**#734**, a new page), the home page (**#378**) and comment replies (**#266**).
- Walked on the local stack with the code on `main` after PR #805: `npm run invite -- jo.new@example.test`, then that
  address signed in from the home page. Replies are drawn on a one-track project with three comments (one resolved).
- Frames: desktop (1280) and phone (iPhone 13), dark and light, in this folder and in the project Library
  (`537-invite-flow/`). Copy is a proposal, in our own words.
- Scripts: `scripts/walk.mts` (the walk), `scripts/seed.spec.ts` (the replies project: copy into `apps/web/e2e/`, run
  it alone, delete the copy, then insert the three comments named in `mock.mts`), `scripts/mock.mts` (mockups: the real
  pages with injected markup in the design tokens; the emails as standalone HTML in the notification emails' layout).
  Paths in them are from the cloud session that made them (`/tmp/s537/`, `/home/user/mixdown/`).

## Decision for RG

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | What does the home page (#378) say? | **A** one screen: the sentence, Sign in, the client line, the developer footer; **B** A plus "What it does" in three rows | **B** (picked, RG 2026-12-19) |
| 2 | What does a new engineer meet at first sign-in (#734)? | **A** the Terms only; **B** "Welcome": your name and studio name (both optional) above the Terms, one Agree and continue | **B** (picked, RG 2026-12-19) |
| 3 | The invite email (#733), the re-run rule, and its look on the sign-in email | One treatment, below | As drawn (approved, RG 2026-12-19) |
| 4 | How a reply thread looks (#266) | One treatment, below; collapsed threads drawn only to show why not | As drawn (approved, RG 2026-12-19) |

On RG's yes, `needs-design` came off #378, #734 and #266. #378 is `ready`; #734 and #266 still wait on their
ADRs (`needs-adr`); #733 is already `ready` and builds what point 3 says.

## The states, in order

Each: what it's for, and whether it's **jarring** (layout jump, flash, content moving), **useless** (shows nothing the
person needs) or fine.

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| W1 | `npm run invite -- jo.new@example.test` prints `created (local)`; Mailpit stays empty. A second run prints `exists` | (terminal) | Make the account (ADR 0004) | **Nothing reaches the invitee** (finding 1) |
| W2 | Home page `/`: "Hello, universe!", "Week 2: the core loop…", one amber **Go to my projects**. No header, no theme switch, no Terms link | [desktop](before/01-home-desktop-dark.png), [light](before/01-home-desktop-light.png), [phone](before/01-home-phone-dark.png) | Whoever typed the domain | **Useless** (finding 2) |
| W3 | Go to my projects → `/login?next=/projects`: "Sign in to Mixdown", Email, Send magic link, the terms line | [desktop](before/02-login-from-home-desktop-dark.png), [light](before/02-login-from-home-desktop-light.png), [phone](before/02-login-from-home-phone-dark.png) | Sign in | Fine |
| W4 | **Sending…**, then "If jo.new@… has an account, a sign-in link is on its way. Open it in this browser." | [sending](before/03a-sending-desktop-dark.png), [sent](before/03b-sent-desktop-dark.png) | | **Says the opposite of the email** (finding 4) |
| W5 | The email: "Your Mixdown sign-in link", unstyled HTML, "you can open it on any device" | [desktop](before/04-magic-link-email-desktop.png), [phone](before/04-magic-link-email-phone.png) | The link | **Bare** next to every other Mixdown email (finding 3) |
| W6 | The link, opened in another browser → `/auth/callback` → `/projects` | (redirect, no paint) | Sign in | Fine: works across devices, `next` falls back to `/projects` |
| W7 | Projects, empty: "No projects yet. Start one to upload your first mix." and the drop hint; the header shows the email | [desktop](before/06-projects-empty-desktop-dark.png), [light](before/06-projects-empty-desktop-light.png), [phone](before/06-projects-empty-phone-dark.png) | The engineer's home | Fine as an empty state; **no Terms, no name** (finding 5) |
| W8 | New project dialog, first time | [desktop](before/07-new-project-desktop-dark.png), [phone](before/07-new-project-phone-dark.png) | | Fine |
| W9 | Profile: Display name and Studio name empty ("You haven't set a name yet…") | [desktop](before/08-profile-new-desktop-dark.png), [phone](before/08-profile-new-phone-dark.png) | How clients see them | Nothing leads here (finding 5) |
| W10 | `/` signed in: the same placeholder | [desktop](before/09-home-signed-in-desktop-dark.png) | | Useless (finding 2) |
| W11 | The same sign-in link again → `/login?error=link`: "That sign-in link is invalid or has expired. Request a new one." | [desktop](before/05b-link-used-desktop-dark.png) | | Fine |
| W12 | An address that was never invited: the same "on its way" line, no email | [desktop](before/11-stranger-sent-desktop-dark.png) | Not say who has an account | Fine (and right) |
| W13 | `/terms` | [desktop](before/10-terms-desktop-dark.png), [phone](before/10-terms-phone-dark.png) | | Fine; its "short version" is reused below |

## Findings

1. **The invitee hears nothing** (W1). `invite.mjs` makes the account and stops; RG writes to each person himself.
   `supabase/templates/invite.html` exists but nothing sends it.
2. **The home page is a leftover** (W2, W10). It talks about a sprint, greets the universe, and its only action
   sends a stranger to a sign-in form they can't use. It's also the one page without the header and theme switch.
3. **The sign-in email is bare** (W5). Every notification email has the wordmark, a card and an amber button; the
   sign-in email, the first one an engineer gets, is unstyled text with a blue link.
4. **"Open it in this browser" is wrong** (W4). The email says any device, and opening it elsewhere works (W6); only
   the page they asked from (`next`) is lost.
5. **A new engineer is never asked who they are** (W7, W9). Nothing asks for a name or a studio name, so their first
   review link says "Mixes have been shared with you" (`apps/web/src/app/s/[token]/page.tsx`) and the client can't
   tell whose link it is. #80 made the studio name; nothing leads to it.
6. **The invite link lasts an hour** (probe). Invites share the magic links' `otp_expiry = 3600`. An invite read the
   next morning fails with W11's message. The fix is in the email's words (how to get a new link), not a longer
   expiry, which would also lengthen every magic link.
7. Fine as they are, and kept: the login page, Sending…, the cross-device callback, the expired-link message, the
   same answer for an address that was never invited, the empty Projects page and the New project dialog.

## 1. The home page (#378): A or B (recommend B)

| | A · one screen | B · one screen and what it does |
| --- | --- | --- |
| Frames | [desktop](mockups/H-A-signed-out-desktop-dark.png), [phone](mockups/H-A-signed-out-phone-dark.png) | signed out: [desktop](mockups/H-B-signed-out-desktop-dark.png), [light](mockups/H-B-signed-out-desktop-light.png), [phone](mockups/H-B-signed-out-phone-dark.png), [phone light](mockups/H-B-signed-out-phone-light.png); signed in: [desktop](mockups/H-B-signed-in-desktop-dark.png), [phone](mockups/H-B-signed-in-phone-dark.png) |
| What | "Private beta · invite only" tag; "Mix review and approval, by link."; one sentence on what it does and that the client needs no account; **Sign in** (amber); "Got a link from your engineer? Open it from their message"; footer: repo (mono), license, how it's built, Terms | A, plus "What it does": three rows from the feature comparison's strengths (one review one email; louder doesn't win; a record of who approved what) |
| Costs | Says what, not why | One card more to keep true when a feature changes |

**Why B.** A portfolio reader and an invited engineer both want to know why this and not a shared folder; three
concrete rows answer that without a marketing page (#152). Lossless playback and recorded reviews, the other two
strengths, are left out to keep it to three.

Both:
- **Signed in: the same page, with Your projects** as the amber action and the app header. No redirect: a client's
  review-link session is signed in too (anonymously), and a redirect would send them to `/projects`, which 404s for
  them.
- The status is the tag ("Private beta · invite only"), with no date or sprint in it.
- The header is the link pages' (wordmark and theme switch), as on `/login`.
- The repo link sits in one constant (#378's note), in the footer, quiet.

## 2. First sign-in (#734): A or B (recommend B)

| | A · Terms only | B · Welcome: who you are, then the Terms |
| --- | --- | --- |
| Frames | [desktop](mockups/T-A-terms-only-desktop-dark.png) | [desktop](mockups/T-B-welcome-desktop-dark.png), [light](mockups/T-B-welcome-desktop-light.png), [phone](mockups/T-B-welcome-phone-dark.png), [phone light](mockups/T-B-welcome-phone-light.png) |
| What | "Welcome to Mixdown. One thing before your projects.", the Terms' short version (as on `/terms`), a link to the full text with its version and date, **Agree and continue** | "Two things before your projects": **Your name** and **Studio name** (both optional, hints say where clients see them), then the same Terms block and **Agree and continue**, which saves all three |
| Costs | Finding 5 stays open | Two fields more on the step; they save through the profile's existing writes |

**Why B.** The step is the one moment a new engineer will certainly see, and finding 5 costs them on their first
share. B doesn't force anything (both fields optional) and adds no table or rule: names already have their columns
and functions. A version bump shows the Terms only, never the names again.

Both:
- **Asked again** when the Terms version changes: "The beta terms changed", the same block, Agree and continue, and
  "Not now? Sign out": [desktop](mockups/T-again-desktop-dark.png), [light](mockups/T-again-desktop-light.png),
  [phone](mockups/T-again-phone-dark.png).
- One button, no checkbox: the button says what it does. "Signed in as … · Sign out" under it.
- Layout as `/login` (the same sign-in shell and narrow column), since it's part of signing in.
- Where acceptance is stored and who can write it is #734's ADR, not this pass.

## 3. The invite email (#733)

[desktop](mockups/E-invite-desktop-dark.png), [light](mockups/E-invite-desktop-light.png),
[phone](mockups/E-invite-phone-dark.png), [phone light](mockups/E-invite-phone-light.png). The notification emails'
layout (wordmark, card, amber button). Subject "Ryan invited you to the Mixdown beta"; "You're invited to the Mixdown
beta", "From Ryan, who runs Mixdown"; one sentence on what Mixdown is and that the account for their address is ready;
**Sign in to Mixdown**; "The button works once, within an hour, on any device. After that, get a new link at
mixdown.audio/login with this address." (finding 6). Footer: why they got it, and that ignoring it does nothing.

- **Replaced in #733 (PR #828):** the admin `invite` endpoint leaves the account unconfirmed until its link is used,
  and with confirmations off (local, CI) a public `/signup` for that address returned a session. Invites now go out as
  the Magic Link email, sent after the account is created confirmed, with an `invite` flag on the account that
  switches the template's words for that one send. The decision below is kept as it was made.
- **How it's sent: Supabase Auth's Invite email**, the path the sign-in email already takes (Resend SMTP on
  production, Mailpit locally). Probed locally: after the allowlist row, the admin `invite` endpoint makes the account
  and sends `invite.html`, whose link signs in through `/auth/callback` (Site URL is `/auth/callback` locally and on
  production). So ADR 0004's one step holds, no new key goes on RG's Mac, and it doesn't count against ADR 0014's 50
  a day (that cap is the app's own sender).
- **Running it again** (#733's open box): someone invited who never signed in gets the invite again (the endpoint
  re-sends, probed); someone who has signed in gets nothing, and the script says "has signed in before; they can get a
  link at /login".
- **The sign-in email gets the same look**: [desktop](mockups/E-signin-desktop-dark.png),
  [light](mockups/E-signin-desktop-light.png), [phone](mockups/E-signin-phone-light.png) (finding 3). It's the same
  kind of template change, so it rides with #733, with the W4 line reworded to "Open it on any device. On this one,
  you'll come back to this page." (finding 4).
- "Ryan" is written in the template: only RG invites during the beta. Workspace member invites (#19) change that.

## 4. Comment replies (#266)

Thread: [desktop](mockups/R1-thread-desktop-dark.png), [light](mockups/R1-thread-desktop-light.png),
[phone](mockups/R1-thread-phone-dark.png), [phone light](mockups/R1-thread-phone-light.png). Deleted parent and a new
reply on a resolved thread: [desktop](mockups/R2-deleted-and-resolved-desktop-dark.png),
[light](mockups/R2-deleted-and-resolved-desktop-light.png), [phone](mockups/R2-deleted-and-resolved-phone-dark.png).
The client's review page: [desktop](mockups/R4-client-desktop-dark.png), [phone](mockups/R4-client-phone-dark.png),
[phone light](mockups/R4-client-phone-light.png).

- **Reply** joins each top-level comment's actions (before Edit and Resolve). Replies have no Reply, Resolve or pin.
- **Replies show open**, under the comment, indented behind a rule: name, Studio tag on the client's page, relative
  time, text; Edit and Delete for the author, Delete for a studio member on anyone's reply (ADR 0013's rights).
- **The reply box** opens at the thread's end: a plain text area, **Send reply**, Cancel, "Replying to J.M. · no
  timestamp" (the #46 rule: no pill, seeking never adds one).
- **One pin per thread** on the waveform: the parent's.
- **A deleted parent with replies** stays as "Comment deleted" at its time, with its replies; it takes no new ones.
- **A reply on a resolved thread** doesn't reopen it: the thread stays resolved and the reply shows **New**; the studio
  can Reopen.
- **Why not collapsed** ([R3](mockups/R3-collapsed-desktop-dark.png), "2 replies ▾"): threads here are one to three
  replies, and collapsing hides the answer the client came back for. A long thread can collapse later if one appears.
- The rules (no reply to a reply, the deleted parent, resolve) are the ADR 0013 amendment's to decide (heavy item 4);
  these frames show the recommendation.

## Not checked

- Real delivery through Resend on production, the hosted sender name, and the 1-hour link from a real inbox.
- How Gmail, Apple Mail and Outlook render the emails' dark mode (the layout is the notification emails', which are
  already in use).
- The phone frames are Chromium at iPhone 13 size, not a real phone.
