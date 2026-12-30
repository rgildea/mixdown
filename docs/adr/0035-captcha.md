# 0035. Captcha: Cloudflare Turnstile on Listen and sign-in, and our own limits on sign-in email

- Status: Accepted (RG, 2026-12-29)
- Date: 2026-12-29
- For #23, before client accounts (#434). Amends ADR 0034, point 8.

## Value and cost
**What it buys.** Opening sessions or asking for sign-in links in bulk becomes slow and costly for a script, and clients'
codes can't use up the email that engineers need to sign in. So client accounts can go live.

**What it costs.** Listen and the login page depend on one more service. If Cloudflare's check is blocked or down,
nobody new can open a link until it works again or RG switches it off. A client's browser also sends Cloudflare details
about itself.

**Recurring cost: $0.** Turnstile's free plan has unlimited checks and 20 widgets; we need one. The email limits
(points 9 to 12) are free on our Supabase plan and send through the Resend account we already have.

## Context
Supabase can ask for a captcha, from hCaptcha or Turnstile. It is one switch for the whole project, so it covers
Listen (which starts a guest session) and the login page together. ADR 0034 requires it before client accounts and left
three questions: which one, what happens when it can't load, and what else limits a request for a code. "Listen asks for
nothing" has to stay true.

## Decision
**Use Cloudflare Turnstile, out of sight unless it doubts a visitor. Without an answer nobody gets in, and the page says
what to do. Sign-in email also gets our own limits, because a captcha alone doesn't hold them.**

### The check
1. **Turnstile, in "managed" mode, shown only when it needs a click.** Most people see nothing. Someone it doubts gets a
   checkbox, never a puzzle. The modes that never show anything would leave that person with no way in.
2. **It runs when it's needed, not when the page opens:** on Listen, and only if this browser has no session yet, and on
   Send in the login form. Someone who only looks at the page, a returning client and a signed-in engineer never load it.
3. **No new package.** One small component of ours loads Cloudflare's script.

### When it can't load or fails
4. **Nobody gets in without it, and we say so plainly.** A way around it for "it didn't load" would work for a script too.
   The button stays, and under it, after about 10 seconds at most: "We couldn't check your browser. Turn off any ad or
   content blocker for this page and try again, or open the link in another browser." The login page says the same
   about signing in.
5. **Clients who have already listened aren't affected.** Only a new session needs the check, not an existing one.
6. **If Cloudflare is down,** RG turns the captcha off in the Supabase dashboard. That needs no deploy, and the runbook
   says how. The audio comes from Cloudflare too, so playback may be down at the same time.

### Where it's on
7. **Production only.** The local stack, CI and previews keep it off, and the page asks for no check when no site key is
   set. The invite script and the E2E sign-in use the admin key, which Supabase lets through without a captcha.
   `docs/development.md` will say how to turn it on locally with Cloudflare's test keys.
8. **The code goes live first, then the switch.** In the other order nobody could open a link or sign in.

### Limits on sign-in email (built in #976)
9. **We decide whether each sign-in email goes out.** Supabase can hand every one to our server before it is sent (its
   Send Email hook). Our server asks the database, which either counts the email and lets it go or refuses it. The rule
   therefore holds for the raw API too, which no check on the page can do.
10. **Only Supabase can ask us to send, and only our server can count.** Supabase signs each request with a shared secret,
    and our server refuses one whose signature is wrong. The counting function does nothing without a key kept in
    Supabase Vault, the same way the notification worker's functions work (ADR 0014, point 3). So no service-role key is
    needed, and someone calling the function directly can't use up an allowance; a pgTAP test proves it. That is two new
    secrets, named in `.env.example` without their values.
11. **Clients and engineers get separate allowances,** and each address and each guest has a small one of its own. An
    account with a studio counts as an engineer, everyone else as a client. An invited engineer has a studio before the
    invite is sent, so the invite uses the engineers' allowance. Clients' emails can then never use up the
    engineers' share, which no Supabase setting offers. #976 picks the numbers, with the engineers' share large enough
    that one address at its limit can't use it up for the others.
12. **Only the kinds of email the app uses are sent; every other kind is refused and logged.** Today that is the sign-in
    link, which is also the invite. #434 adds the two code emails: registering, and signing in on another device. Until
    then only engineers get sign-in email, so #976 fixes today's weakness by itself.

Why the captcha alone isn't enough is left out here while #976 is open.

## Alternatives considered
- **hCaptcha:** its free plan shows most people a challenge, which breaks "Listen asks for nothing". The quiet mode
  starts at $99 a month paid yearly, or $139 month by month. It would also add a new company to every client's visit.
- **Let people in when the check can't load:** kinder to someone with a blocker, but it makes the captcha optional for
  the scripts it is there to stop.
- **Start the check when the page opens:** Listen might feel a moment quicker, but everyone who opens a link would be
  checked, including people who never press it.
- **Only the captcha and Supabase's own limits:** less to build. The hourly limit stays shared, so clients' codes could
  still lock engineers out.
- **Our notification queue for the codes:** it runs once a minute, too slow for a code someone is waiting for.

## Consequences
- **Privacy:** Cloudflare gets the visitor's IP address and browser details, and also uses them to improve its bot
  detection. It already serves clients their audio, so it isn't a new company, but it is a new use. The Terms and privacy
  notice name it and link Cloudflare's Turnstile notice, so `TERMS_VERSION` goes up (ADR 0032).
- **Sign-in email moves into our app.** The magic link, invite and code emails are sent by our server, no longer by
  Supabase, so their templates live in the repo instead of the dashboard. If our app is down no sign-in email goes out, but then
  there is nothing to sign in to either. Supabase waits five seconds at most for the hook.
- Supabase's own hourly limit stays on as a backstop, set above ours.
- **Accepted risk:** the allowances go by who an email is for, not by who asked for it. Someone who targets one engineer's
  address could delay that engineer's next sign-in. The captcha makes it slow, and an engineer
  who is already signed in stays signed in. Other engineers are affected only if several addresses are targeted at once.

## What was checked
**On a local stack** (Supabase Auth 2.198, the captcha on, 2026-12-29):
- A new guest session and a sign-in link are refused without a captcha answer.
- An existing guest session keeps working and refreshes, and a sign-in link opens.
- The invite script's request and the E2E sign-in work without a captcha.
- The hook sees who an email is for. When it refuses, the caller gets the refusal and nothing is saved.

**Not checked, so the build does it first:**
- Turnstile itself, on a phone, a desktop and with a content blocker. Cloudflare can't be reached from where this was
  written.
- The login form's request reaches Supabase from our server, so Cloudflare sees a different address there than in the
  browser. Its docs call that address optional. If it minds, the browser makes the request itself.
- The hook calling our server. It was tried as a database function that only accepts or refuses.

Sources, read 2026-12-29: [Turnstile plans](https://developers.cloudflare.com/turnstile/plans),
[Turnstile modes](https://developers.cloudflare.com/turnstile/concepts/widget/),
[Turnstile privacy](https://www.cloudflare.com/turnstile-privacy-policy/), [hCaptcha Pro](https://www.hcaptcha.com/pro),
[Supabase captcha](https://supabase.com/docs/guides/auth/auth-captcha),
[Supabase Send Email hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-29 | Created. | #23: client accounts need it first (ADR 0034). |
| 2026-12-29 | Points 10 to 12: how the hook and the counter are protected, whose allowance an email uses, and that other kinds of email are refused. PR #994. | Claude review on PR #994. |
| 2026-12-29 | Point 11 and Consequences: how large the engineers' share must be, and the risk that stays for a single address. The value is worded to match. PR #994. | Second Claude review on PR #994. |
| 2026-12-29 | Accepted by RG, both the captcha and the email limits. The accepted risk says when other engineers are affected. PR #994. | The email limits keep clients' codes from using up engineers' sign-in email; the wording is from the third Claude review. |
| 2026-12-30 | Points 9 to 12 built. The numbers: engineers 35 emails a day, 5 an hour and 10 a day per address; clients 15, 3 and 5, also per guest. Checked on a local stack: the hook calling our server over HTTP, a refusal reaching the caller, and an invite. | #976. |
| 2026-12-30 | Points 1 to 8 built. When the check fails or can't load, the page still asks Supabase, without an answer, and shows the message when Supabase refuses. | #23: so that switching the captcha off in Supabase lets people in without a deploy (point 6). Tried on a local stack with Cloudflare's script and test keys: passing, a checkbox, failing, blocked, and an answer Supabase refuses. Left for production: a real key on a real phone and Mac, and the login form's request coming from our server. |
