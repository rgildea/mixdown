# Mixdown positioning

Status: rewritten 2026-11-25 after the approvals product review (Ryan, epic #198; replaces "Mix approval for bands",
#193). Evidence: `docs/research/2026-11-competitive-analysis.md`, `docs/research/2026-11-competitive-landscape.md`
and Ryan's hands-on trial of competing tools (2026-11-24). Revisit after the first real client project (#223).

## In one line
**Send a mix, get a clear answer, and always know what's next.**

## What Mixdown is for
Mixdown is a portfolio piece that should read as a real product: a named user, a painful problem, a loop that solves
it end to end on production, and visible choices about what we left out. The bar is **"it makes sense"**, not "it
beats the competition". A solo project can't outbuild funded tools, and trying to would make Mixdown worse at the one
loop it serves.

## Who it's for
- **Buyer and daily user:** a freelance mix or mastering engineer working remotely with independent artists. Ryan is
  the first user.
- **Client:** the artist or the band's point of contact. Opens a link on a phone, listens fairly, says what's wrong
  or approves.
- **Extra listeners:** other band members, a manager, a label. Listen and comment without an account.
- **Not for (now):** post-production and video, catalogue management at labels, real-time sessions, stem
  collaboration.

The job: **get from a first mix to approved, paid and delivered with less chasing.**

How sign-off really works (Ryan, 2026-11-24): an engineer wants one point of contact; a band wants consensus with its
own politics (the singer or songwriter often decides). Mixdown encodes neither. It records who approved what and
leaves the politics to the band.

## The honest picture
Almost everything Mixdown does today is **table stakes**, and the strongest competitors do most of it better:
timestamped comments without an account, versions on one song, approved vs current, loudness-matched playback
(#91), waveform and mastering stats (#65, #114; others show more, e.g. true peak, DR, PLR, PSR, see #190), one review
link per project with approve and request changes, payment before download.

Rule: for table stakes, **build the plainest version that works**, in our own words and design system, and don't
spend design time on being different.

Where the tools we tried are thin: little changes for the engineer when a project is fully approved, no alert when
the last approval lands, nothing says "all approved", and approval details sit in menus. That is a gap to do well,
not a moat: a competitor could close it in weeks.

## Where we put the care
**The engineer's next step, from first mix to final files.**
- Every project shows its stage and **whose turn it is**: not sent, awaiting client, changes requested or new
  comments, partly approved (3 of 5), approved and ready to send files, awaiting payment, released.
- The engineer's project list sorts "your turn" first. When the last track is approved, that is impossible to miss
  (a distinct email and state).
- Feedback arrives as one batch: the client goes through the project on one review link, marks each track Approve or
  Request changes, adds one note and submits (ADR 0020). The engineer gets one email per review, not one per tap.
  Engineers can record a review that arrived by text or email, labelled as theirs.
- We don't sell revision rounds: another tool's core feature, done better there (2026-11-25).
- Free versus paid delivery is one explicit choice per project, free by default; payment details appear only after
  choosing "Require payment" (#94, #103).

## Bets considered
| Bet | Verdict |
|---|---|
| 1. Serve the band: one hub for every song, version, note and sign-off across all the engineers they hire | Not now: a different buyer that pays little and churns after a release |
| 2. Turn messy feedback (texts, voice memos, vague notes) into one de-conflicted revision list per round (#13, #157) | Candidate to test next; Ryan hasn't decided (2026-11-25) |
| 3. The engineer's next step, first mix to final files | **Core**: fits the loop and the portfolio story |
| 4. Own a niche (a genre or community) | Not now: it's distribution, not product |

## What we deliberately won't do
- **Encode band politics.** No designated approvers, consensus rules or approval roles (ADR 0015 superseded by 0020).
- **Chase competitors' feature lists.** No race on mastering stats, DDP, verification links or checkout options.
- **Copy anyone's identity.** No borrowed product names, copy, branded feature names or layouts. Our UI comes from the
  "Control room" design system (`docs/design-system.md`) and mockups Ryan approves.
- **Make clients sign in or install anything.**
- **Become a CRM.** No contracts, invoices or pipelines beyond "has this been paid?".
- **Lose feedback.** Comments, approvals and versions are kept, never overwritten.

## The name
"Mixdown" is the industry term for bouncing a multitrack session to a stereo mix: the moment a song becomes something
a client can review. Because it is a common term it is likely a weak trademark, so a name and trademark check is on
the public beta legal list (#146).

## Checklist for product decisions
Use this when filing or marking a story `ready`. Put the answers in the issue.
1. **Loop:** does it help a client listen, comment, approve or request changes, or help the engineer act on that?
   If not, `later`.
2. **Who asked:** a real client, Ryan's own sessions, or research with a source? Name it.
3. **Table stakes or care?** Table stakes get the plainest version that works. Design time goes to the engineer's
   next step.
4. **Own expression:** is the name, copy and layout ours (design system, Ryan-approved mockup)?
5. **Client stays free of friction:** no account, no app, works on a phone browser.
6. **Whose turn:** does it make the next step clearer for the engineer, or at least not blur it?
7. **Nothing lost:** comments, approvals and versions are kept, not overwritten.
8. **Fits the position:** would it make sense on a page titled "Send a mix, get a clear answer"? If not, flag it.

## How we'll know
The test is one real client project (#223) run end to end on production, with Ryan never having to ask "where are
we?". Watch: time from first link to full approval, rounds per song, feedback that arrived outside Mixdown (evidence
for bet 2), whether the client used Request changes, and whether the record answered "which file did they approve?"
without digging.
