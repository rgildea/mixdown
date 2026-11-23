# Mixdown positioning

Status: draft for Ryan (2026-11-23, #193). Evidence: `docs/research/2026-11-competitive-landscape.md` and `docs/research/2026-11-competitive-analysis.md` (read
19–21 Nov 2026, public pages only). Revisit after the first real client project and before the public beta (#146).

## In one line
**Mix approval for bands: everyone hears the same mix fairly, and only the one person the band chose can sign
off.**

## Who it's for
- **Buyer:** a freelance mix or mastering engineer working remotely, mostly with independent bands (3–6 people,
  often no single leader). Ryan is the first user.
- **Their clients:** band members, managers and labels who will not make an account or install an app. They open a
  link on a phone, listen, comment, and leave.
- **Not for (now):** post-production and video teams, labels managing catalogues, sync pitching, real-time
  sessions, producers collaborating on stems.

## The problem
The technical half is solved by many tools. The half that still hurts is social:
1. **Notes come from everywhere and disagree.** Four band members send notes by text, email and DM, and they
   contradict each other. Engineers handle this with a policy ("one email of notes, one decision maker"), not
   software.
2. **Nobody is sure what was approved.** Version folders in Dropbox, "final_final_v3.wav", and an approval in a
   text thread that can't be traced back to a file.
3. **Louder sounds better.** Clients prefer the louder bounce, so a quieter, better mix loses an A/B.
4. **Clients won't adopt tools.** Email and Dropbox are free and familiar; anything that asks for an account or an
   app gets ignored.

## Why Mixdown wins
Be honest about which of these are ours and which are table stakes.

**Ours (not found in the tools we read, or done differently):**
- **Only the chosen approver can approve, with no login** (ADR 0015). Listeners and the approver get different
  links; the approver's personal link works only on the first device that opens it, so a forwarded link can't
  approve. Soneam's approval is pressed on the shared review link by anyone who has it, with no designated approver
  ([Soneam help](https://soneam.com/help/make-client-approval-a-step/), read 2026-11-23). Mixup has view/edit/approve
  roles per link and Pibox names the approver, but we found no tool that stops a forwarded link from approving.
- **A waveform drawn from loudness, not peaks** (#65; unverified: our research didn't compare waveforms). Bars show
  how loud each moment feels, so a crushed master looks crushed. Paired with per-version LUFS and peak for the
  engineer.
- **Built for bands' disagreement** (direction, not built yet): who said what, conflicting notes side by side,
  routed to the approver. Nobody we read does this in software.

**Table stakes (we build them because clients expect them, not because they set us apart):**
loudness-matched playback (#91; Soneam, Mixup, ClearMix and Opusonix all ship it), timestamped comments without an
account, versions on one song, resolve, browser-first on phones, flat pricing. Also **approved vs current shown
separately** (#90, ADR 0015) and an **approval record that keeps withdrawals**: Soneam shows the approved version and
approver beside the review link while the player plays the current version, keeps an approval with its version
after new uploads, and shows a withdrawn approval as withdrawn rather than deleting it
([Soneam help](https://soneam.com/help/make-client-approval-a-step/), read 2026-11-23).

**How we win against "just email and Dropbox":** one link the engineer can send once and never resend, that opens
instantly on a phone, plays fairly, and ends in a clear "approved" the engineer can point to.

## The name
"Mixdown" is the industry term for bouncing a multitrack session to a stereo mix: the moment a song becomes
something a client can review. It describes the job, it wasn't derived from Mixup, and the products are different
words. Because it is a common term it is likely a weak trademark, and other products may already use it, so a
name and trademark check is on the public beta legal list (#146) before we spend money on the brand.

## What we deliberately won't copy
Shared features are fine; borrowed identity isn't. We don't copy:
- **Names, copy and branded feature names.** No "Fair Loudness", "rounds", "punch list" as product terms. Ours are
  plain: "Match loudness", "Approve", "Current".
- **Layouts and visual design.** Our UI comes from our own "Control room" design system (`docs/design-system.md`) and
  mockups Ryan approves.
- **Soneam's model as a whole.** We use workspaces → projects → songs → versions (ADR 0004; projects from ADR 0017,
  #89, Sprint 5). Projects group songs as a single or an album; it's a common pattern, and our rules and words come from
  our own ADR and mockups.
  Comment carry-forward (#192) is a common pattern (Soneam and Dropbox Replay both have it) and we'll design our own rule.
  Streaming-platform loudness previews and checksummed approval certificates stay out unless a real client needs
  them.
- **Anything that makes clients sign in or install** (native apps, DAW plugins as the main surface).
- **Deleting feedback with a version** (Filepass). Feedback history is the point.
- **Per-seat pricing, AI-assistant sprawl, CRM and contracts.** Our loop is small on purpose.

## Checklist for product decisions
Use this when filing or marking a story `ready`. Put the answers in the issue.
1. **Loop:** does it help a client listen, comment or approve, or help the engineer act on that? If not, `later`.
2. **Who asked:** a real client, Ryan's own sessions, or research with a source? Name it.
3. **Table stakes or ours?** If three or more tools ship it, build the plainest version that works and don't spend
   design time on being different. If it's one competitor's distinctive idea, say why *our* users need it.
4. **Own expression:** is the name, copy and layout ours (design system, Ryan-approved mockup), not traced from a
   competitor's screenshots?
5. **Client stays free of friction:** no account, no app, works on a phone browser.
6. **Bands:** does it make "who decided" clearer, or at least not blur it?
7. **Nothing lost:** comments, approvals and versions are kept, not overwritten.
8. **Fits the position:** would it still make sense on a page titled "Mix approval for bands"? If not, flag it.

## Open questions
- Is "bands" the right wedge, or is it Ryan's own client mix? Check after the first real client project (#12).
- Competitor claims above come from marketing pages; trial Soneam (free tier) before leaning on the
  approver-link or loudness waveform claims in public copy.
