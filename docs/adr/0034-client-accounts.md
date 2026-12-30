# 0034. Client accounts: optional, confirmed by an emailed code, with no studio

- Status: Accepted (RG, 2026-12-29)
- Date: 2026-12-29
- Spike #961. Amends ADRs 0004, 0005, 0012 and 0014. Mockups, prototype and results:
  [`docs/specs/961-remember-clients/`](../specs/961-remember-clients/README.md)

## Value and cost
**What it buys.** A client who confirms an email is the same person on every device: one name and tag, their own
comments to edit, their approvals to withdraw, "new mix" on whichever device they open. The approval record can say
"email confirmed" where today it can only say "guest".

**What it costs.** Having an account no longer means being an engineer, so the invite-only guard gets one exception, and
the app and database must stop reading "not anonymous" as "engineer". We store a new piece of personal data.
**Recurring cost: $0.** The codes share Resend's free 100 emails a day with sign-in mail and notifications. The $20 a
month Resend plan is already expected before the public beta (#146), and this doesn't bring it forward.

## Context
A client is an anonymous session in one browser (ADR 0005), so a phone and a laptop are two people. ADR 0004 says an
anonymous user never becomes an account, and leaves the exception to this record. RG's direction (2026-12-24): using a
link with no login stays the default, registering is an option, and signing in is preferred to merging guests later.

## Decision
**A guest can turn their session into a client account by typing a code we email them. The account has no studio and no
password. On another device, the same two steps sign them in.**

### The account
1. **The same user, made permanent.** Supabase adds the email to the guest's own user, so the id stays and everything
   they did stays theirs without moving a row. No workspace is made: that trigger runs only for new users.
2. **An engineer is someone with a studio.** `private.is_engineer()` becomes "has a row in `workspace_members`", and the
   app asks the same question in one helper instead of checking `is_anonymous` in eight files. An account without a
   studio is a client, so a mistake here gives too little access, never too much.
3. **The guard's one exception.** An anonymous user may become permanent only with the address a code was sent to, once
   the code came back. Creating a user with an uninvited email is still refused, whichever way it is tried. The
   exception must recognise the confirming step itself, not only that a code was sent. It also refuses
   when Supabase's "Confirm email" setting is off, so a wrong setting can't open it.
4. **No passwords and no change of address for clients,** both refused by the guard. To change address, delete the
   account and register again. A real change of address can come later if someone asks.

### The code
5. **A code, never a link.** A link opens in whichever browser the mail app picks, which can be one more device. It also
   confirms the address for whoever asked: a stranger could type your address, and your click would finish their
   registration. A code has to be typed where it was asked for. The registration email must therefore hold no link.
6. **Eight digits, valid for an hour, used once.** Supabase allows 6 to 10. Eight is much harder to guess and still easy
   to type or paste. The setting is shared with the engineers' sign-in links, which don't change.
7. **One form for both cases.** The client types an address. If it is new, they are registered; if it has an account,
   they are signed in. A code always arrives, so nobody has to know which one they are.
8. **Limits.** Supabase's own limits are per address, per network and per hour for the whole project. The hourly one is
   shared by clients and engineers, and no setting holds part of it back for engineers' sign-in mail. **The captcha (#23)
   must be live before client accounts are** (RG, 2026-12-29). It covers Listen and the login page too. The captcha makes
   using up the hour slow and costly for a script, not impossible, so sign-in email also gets our own limits, with
   separate allowances for clients and engineers (ADR 0035). They are built, and the hosted values checked, in
   #976, before the first build story (#434).

### On the page
9. **Listen stays the main button and asks for nothing.** Below it: "Sign in or sign up for a free listener account".
10. **The offer comes after a review is sent,** as one card that takes the place of today's "Want to hear when the next
    version is up?". Not now closes it for good on that project. After that, and for someone who only comments, the
    quiet line under the track list stays.
11. **Signing in before a first comment.** "Commented on another device? Sign in" sits under the name field. It opens a
    dialog, so a comment being written isn't lost.
12. **They never leave the page.** With no link to follow there is no way back to work out. A password (ADR 0028) is
    asked for only if the account hasn't typed the current one on any device. A closed link still says it is closed.
13. **Signed in,** the header shows the client's name, with Sign out on this device and Delete account.

### What was done as a guest
14. **Signing in brings along what this browser did as a guest.** Before signing in, the guest's session gets a one-time
    secret, good for 24 hours. The account hands it back, which proves that one person holds both, and the comments, reviews, plays and
    access move over. Where both already have access to a project, the one that works is kept, so signing in never takes
    access away. We never look for guests on other devices, and never match people by name.
15. **Two exceptions stay a guest's:** a review approving a version the account has already approved, and anything on a
    project of the account's own studio (an engineer testing their link in a private window).

### What others see
16. **The approval record says "email confirmed" instead of "guest"** for reviews sent while signed in. It is stored with
    the review, so registering later doesn't change an older entry.
17. **The studio doesn't see the address** unless the client asks for emails about that project (ADR 0014 already shows
    it then). The card says so.
18. **A shared inbox is one client,** with one name. Anyone who can read the inbox can sign in as that client. Bandmates
    who want their own name use their own address, or stay guests.

### Emails about new versions and files
19. **A separate tick, off by default.** Registering doesn't turn them on.
20. **Every new address must be confirmed (settles #865).** Someone who only wants the emails types the same code, and
    has an account from then on; the form says so. Addresses given before this keep working until they are turned off.
21. **An emailed review link (#543)** fills in the address, but remembering the client still takes the code, because
    emails get forwarded. Its "Email me updates" tick can still confirm the address for updates only, as #543 says: the
    worst a forwarded email can do there is start updates that its owner can stop with one click.

### Changing sides and leaving
22. **An engineer who types their address** on a review link signs in to the account they have. Nothing new is made.
23. **A client who is later invited** keeps the account and gets a studio: `invite_user` makes the workspace when the
    account already exists. Today it is made only for a new user.
24. **Delete account** removes the user, the address, the access and the plays at once. Comments and approvals stay,
    under the name they were given with and with no person behind them. `actor_id` on both review tables becomes
    nullable for this.

## Alternatives considered
- **A confirmed email that joins browsers, with no account.** The guard stays as it is, but some 19 database functions and 7
  policies compare rows with the caller's own id, and each would have to look up a person instead. We would also have to
  write our own codes, guess limits and quick sending: our outbox runs once a minute. More to build and more to get wrong
  than one guard exception.
- **A sign-in link as well as the code:** see point 5. Two ways to do one thing, and only one of them is safe to
  register with.
- **Leave what was done as a guest behind:** simpler, but a client who comments and then signs in would find their
  comment locked, which is the problem this record solves.
- **Show the studio the address:** useful on the record, but a client registers once and would then show their address to
  every studio whose link they open.
- **Accounts for everyone:** ADR 0005 already says no.

## Consequences
- ADR 0004's "accounts are invited" becomes "engineers are invited". The public beta's open signups (#146) still needs
  its own record, now only about engineers.
- Someone calling the Auth API directly can learn whether an address has an account. ADR 0004 accepted that for
  engineers; it now covers clients too. The page itself never says it.
- Our server sends both emails (ADR 0035), so no template is needed while its hook is on. The hosted project's own
  template matters only when the hook is off: Supabase's default for this email contains a link.
- "Confirm email" is on in production and off in the local stack. The build turns it on locally, so tests see what
  production does.
- The Terms and privacy notice change (what a client account stores, and deleting it), so `TERMS_VERSION` goes up and
  engineers are asked again (ADR 0032).
- Cleaning up old anonymous users (#135) must leave registered clients alone. They aren't anonymous, so it does.

## Build order
0. **#23, the captcha**, and the hosted limits (#976).
1. **#434, register and sign in by code:** the guard, the engineer check, the landing page, the offer, the name field, the
   header menu, delete account, the Terms.
2. **Bring along what was done as a guest** (points 14 and 15).
3. **"Email confirmed" on the approval record** (point 16).
4. **#865, confirm new addresses for updates** (points 19 and 20).
5. **#543, email the link** (point 21), with its own ADR 0014 amendment for the sending limits.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-29 | Created. | Spike #961: one person on two devices is two clients. |
| 2026-12-29 | Accepted by RG as written. The code is tried on real phones with the first build story (#434), not before. PR #975. | A code is the safer choice whatever phones do; phones only decide how smooth typing it feels. |
| 2026-12-29 | Point 3: the guard recognises the confirming step. Point 8: says plainly that the hourly email limit is shared and can't reserve room for engineers. Point 14: the access that works is kept. PR #975. | Claude review on PR #975. |
| 2026-12-29 | Point 8 and the build order: the captcha is built before client accounts, not only before the public beta. PR #975. | The Claude review found that the shared email limit can't protect engineers' sign-in; RG chose the captcha first. |
| 2026-12-29 | Point 8: the captcha covers Listen and the login page too, the hosted values are checked in #976 before #434, and ADR 0035 adds our own limits on sign-in email. | Two wording findings from the review of PR #975, and the captcha record for #23. |
| 2026-12-30 | Point 3, as built: the confirming step is recognised at commit, by the sign-in with a one-time code that the same transaction records. If Supabase ever stops recording it there, registering is refused. Consequences: our server sends the emails, so the hosted templates are only the fallback. PR for #434. | The row updates are the same with "Confirm email" off, where no code is typed. #976 moved sign-in email to our server. |
| 2026-12-30 | Points 14 and 15, as built: the secret lasts 10 minutes. Downloads move too, and an account without a name takes the guest's. An address for updates moves only on the same link. A review stays a guest's only while both approvals stand. PR for #978. | The first two would show one person as two, or ask for a name again; the third is what opening a new link already does. |
| 2026-12-30 | Point 9: the line under Listen says "Sign in or sign up for a free listener account", where it said "Been here on another device? Sign in". | RG's wording: the old line didn't say that a new client can make an account there. |
| 2026-12-30 | Points 10, 11, 14 and 19, as built: Not now is remembered in the browser, per project. After the code, trying again to bring the guest's work along still works when the first try did but its answer was lost. The secret now lasts 24 hours, not 10 minutes; past that, or once another tab has asked, the page says the work can't come along. PR for #1008. | The page called a late retry a success while the work stayed behind (review of PR #1023; RG asked for the fix). RG: being told the work can move and then that it can't is a bad experience. The secret is only in the open page's memory, so a longer limit adds little risk. |
