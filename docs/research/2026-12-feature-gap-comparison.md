# Research: Mixdown's features against the competition, gaps and opportunities (2026-12-03)

**Question (Ryan, 2026-12-03).** How does what Mixdown does today compare with the competitors in the two November
research docs, and where are the major gaps and the areas of opportunity?

**Basis and limits.** Mixdown's side was checked in the code on `main` at commit `454803a` (3 Dec 2026) and against
the open issues; #351 merged afterwards and changes no row. The competitors' side comes only from
[`2026-11-competitive-analysis.md`](2026-11-competitive-analysis.md) and
[`2026-11-competitive-landscape.md`](2026-11-competitive-landscape.md) (public pages read 19 to 25 Nov 2026, no trial
accounts) plus Ryan's hands-on notes on Soneam (24 to 25 Nov). **No competitor site was re-read for this doc**, so
their cells can be stale. "?" means the research didn't say, not that the feature is absent; where the two research
docs disagree, the cell says so. "Areas of opportunity" lists options; what Ryan decided is in the last section. This doc merges two independent passes made the same day.

## Short answer

Mixdown is level with the field up to the moment a client approves, and has nothing after it. Listening, versions,
comments and approval match or beat the small engineer tools. Release, payment and download control are missing, and
those are what the research calls the strongest workflow idea in the category.

**The three gaps that matter most**

1. **Nothing happens after approval.** No release step, no extra files, no payment lock. Five of the eight closest
   tools have one. Covered by epic #228; spike #357 is in Sprint 10.
2. **The studio can't control the link.** Download of the current original is always on, and there is no password or
   expiry. Most tools offer at least a download switch. Filed from this doc as #427 and #428.
3. **Feedback is one-way and stays in Mixdown.** No replies (#266), no range or voice notes (#139), and no way to get
   notes into a DAW. Six of the eight closest tools have replies; three export markers.

**The three best openings**

1. **Whose turn it is** (#229). The positioning doc already names this as where the care goes, and no tool in the
   research does it well.
2. **Delivery pinned to the approved version, with free or paid as one explicit choice.** Soneam's release follows
   the current version and its free option is hidden; this is the one place the closest competitor is visibly weak.
3. **Several voices, one list** (#157). The research found nobody solving conflicting band notes in software.

None of these is a moat: each could be copied in weeks. The value is in doing the whole path plainly and well.

## What Mixdown does today

The review loop is complete on production. The right-hand column is what a competitor's user would look for and not
find.

| Area | Shipped | Not there |
|---|---|---|
| Sharing | One link per project covering every track, no client account, a message to the client, a comments on/off switch, revoke | Password, expiry (`share_links.expires_at` exists and the database already honours it, but nothing sets it), a download switch, hiding a version (#247), per-person roles |
| Listening | Lossless playback of the uploaded file (an AIFF plays from a FLAC copy), seamless version switching at the same playhead, a studio-chosen current version, loudness-matched playback on by default with a panel showing each version's LUFS-I, sample peak and gain, loudness waveform, Previous and Next track, phone layout | Auto-advance or gapless album play, reference tracks (#141), true peak and other mastering stats (#190), live meter (#191) |
| Comments | Timestamped pins, typed guest name, Studio badge, edit, delete, resolve, three views (This version, All versions, Open as a to-do list) | Replies (#266), ranges (#139), voice notes, earlier versions' open notes as pins on the new waveform, any export |
| Approval | One review over the whole project: Approve or Request changes per track, Approve all, a note. Approved shown apart from current. Withdraw. A printable approval record with name, time, version and SHA-256, visible to the client. The studio can record a review that arrived by text or email | Public verification link, revision rounds (both ruled out in `docs/positioning.md`) |
| Email | To the studio: batched comments, each review, all approved. To the client: opt-in new-version emails with unsubscribe | Preferences (#186), withdrawn-approval email (#349), "files are ready" |
| Files | WAV, AIFF, FLAC, MP3, AAC, M4A up to 500 MB; drop several files, three upload at once and keep going across pages; tags prefill titles; clients can download the current version's original | Release step, extra files, zip, payment lock (all #228), client upload link, resumable uploads (#21) |
| Organising | Projects with ordered tracks, archive, delete, a status per project (In review, Changes requested, 3 of 5 approved, Approved) | Stage and "your turn" sorting (#229), cover art (#187), folders |
| Account | Invite-only sign-in, studio name on client pages | Team members (#19), reviewer accounts (#434), self-signup (#153), plans and billing (#143, #144), DAW plugin, native app, AI |

## Feature matrix

Mixdown answers Yes on the first ten rows; the gap starts at row eleven. The last two rows are context, not features.

| Feature | Mixdown | Soneam | Mixrounds | ClearMix | Filepass | Opusonix | Pibox | Mixup | Samply | Dropbox Replay |
|---|---|---|---|---|---|---|---|---|---|---|
| Client comments without an account | **Yes** | Yes | Yes | Yes | Yes | Part | Yes | Yes | Yes | Yes |
| Versions on one track, with switching | **Yes** | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Lossless streaming | **Yes** | Yes | ? | ? | Yes | ? | Paid plan | Part (48/16 free) | Yes | No (transcodes) |
| Loudness-matched playback | **Yes**, on by default | Yes, on by default | Docs disagree | Yes | No | Yes | No (shows LUFS) | Yes | Docs disagree | No |
| Resolve, open notes as a to-do list | **Yes** | Yes | Yes | ? | Yes | Yes | Yes | ? | No | Yes |
| Approve or request changes | **Yes** | Yes | Yes, per round | Yes | Part | Part | Yes, statuses | Paid plan | No | Part |
| Approval record: who, when, which file | **Yes**, SHA-256, print, withdraw | Yes, SHA-256, verify link | Yes | ? | Part | Part | Part | ? | No | ? |
| Approved shown apart from current | **Yes** | Yes | Part | ? | No | No | ? | ? | ? | No |
| Albums or projects under one link | **Yes** | Yes | Yes | ? | Yes | Yes | Yes | Yes | Yes | Yes |
| Message to the client, comments switch | **Yes** | ? | ? | ? | ? | ? | ? | ? | ? | ? |
| Open notes carried onto the new version | **Part** | Yes, re-pinned | Part | ? | Part (lost on delete) | ? | ? | ? | ? | Yes |
| Continuous or gapless album play | **Part** | ? | Yes | ? | ? | Yes | Yes | Part | Yes | No |
| Mastering stats | **Part**: LUFS-I, sample peak | Yes: LUFS, true peak, streaming previews | ? | Part: dB offset | ? | ? | Yes: LUFS, true peak | ? | ? | No |
| Replies to a comment | **No** (#266) | Yes | Yes | No | No | Yes | Yes | Yes | Yes | Yes |
| Range comments | **No** (#139) | Yes | Yes | ? | No | ? | Yes | ? | ? | ? |
| Voice notes | **No** | Yes | ? | ? | No | Yes | ? | Part | ? | ? |
| Reference track compare | **No** (#141) | Part | No | Yes | Part | Yes | ? | ? | ? | No |
| Download switch on the link | **No** | Yes | Yes | Yes | Yes | ? | Yes | Yes | Yes | Yes |
| Link password | **No** | ? | Yes | ? | ? | ? | ? | Paid plan | Paid plan | ? |
| Release or payment lock on downloads | **No** (#228, #94) | Yes: manual or own Stripe | Yes: Stripe | Part: approval unlocks | Yes: Stripe, PayPal | No | No (delivers, ZIP on Pro) | No | Yes | No |
| Notes out to a DAW (markers or plugin) | **No** | Markers (Pro) | Markers | ? | No | Markers | Plugin | Plugin | Via SoundFlow | No |
| Client upload link | **No** | Yes, 50 GB | ? | ? | ? | ? | ? | ? | Paid plan | ? |
| AI turns feedback into tasks | **No** (#13) | No | Yes | No | No | Yes | Part | Part | No | No |
| Several voices merged, conflicts flagged | **No** (#157) | No | Part | No | Part | No | No | No | No | No |
| Native mobile app | Web, phone tested | Web | Web | Web | ? | Web | Yes | Yes | iOS | Yes |
| Price for a solo engineer | None yet (#143) | $8 to $10/mo | $8 to $15/mo | ? | $19 to $24/mo | ? (sold as a lifetime deal) | $8 to $10/user | $15/user | $5/mo | +$10/user on Dropbox |

Mixdown's Part cells: open notes from earlier versions show in the Open and All versions lists but not as pins on
the new waveform; a project has Previous and Next track buttons but does not play on by itself; the stats shown are
integrated loudness and sample peak only. Mix Revision and DISCO are in the research docs and left out here for
width; neither changes a conclusion.

## Major gaps, ranked

Ranked by how much a working engineer comparing tools would miss each one. Gap 1 is the only one that breaks the
product's own promise ("first mix to approved, paid and delivered"). Gaps 2 to 5 are small and are what a visitor
comparing feature lists would notice first. Gaps 6 to 10 are parity work the positioning doc says to build plainly
or skip.

| # | Gap | Who has it | Why it matters | Covered by | Size |
|---|---|---|---|---|---|
| 1 | Release, extra files and a payment lock after approval | Soneam, Filepass, Mixrounds, Samply; ClearMix in part; Pibox delivers | "Getting paid" is a top pain in the research. Mixdown stops at approved | Epic #228: spike #357 (Sprint 10), then #103, #358, #359, #384, #94 | Large |
| 2 | A download switch | Every tool with downloads | A client can always save the current original. That also makes any later lock an honour system, which #357 has to settle | #427 (before the private beta, after #357) | Small |
| 3 | Link password and expiry | Mixrounds; Mixup and Samply on paid plans | Cheap reassurance for unreleased music. #230 was closed with only the message and the comments switch built | #428 (before the private beta) | Small |
| 4 | Replies | Six of the eight closest tools | A studio can't answer "which vocal?" next to the note, so the conversation moves back to text and email | #266 (later, p2) | Small to medium |
| 5 | Earlier open notes on the new version's waveform | Soneam, Dropbox Replay | The client can't see at the pin whether last round's note was addressed. Decided as a list in #102; re-pinning wasn't planned | #429 (later) | Small |
| 6 | Getting notes into the DAW | Soneam, Mixrounds, Opusonix export markers; Pibox, Mixup, Mix Revision have plugins | The engineer retypes or tabs back and forth. A marker (.mid, CSV) or text export is small; a plugin is not | #430 (later) | Small (export) |
| 7 | Range and voice notes | Soneam, Pibox, Mixrounds (ranges); Soneam, Opusonix (voice) | Clients describe a section, not an instant, and often prefer talking | #139 (ranges, before the private beta); voice sits near epic #13 | Medium each |
| 8 | Reference tracks and client uploads | ClearMix, Opusonix (reference); Soneam, Samply (upload link) | Clients set expectations with reference songs, and have no way to send a file | #141 (before the private beta); upload link #431 (later) | Medium |
| 9 | An album that plays through | Samply, Mixrounds, Pibox, Opusonix; the feature Gearspace users praise most | Sequence and gaps are part of approving a record; there is no sequence approval either | #432 (before the private beta); Sprint 11 Listening is the natural home | Medium |
| 10 | Fuller mastering numbers | Soneam, Pibox show true peak; ClearMix an offset | Mastering clients ask for true peak, LRA and streaming previews; we show LUFS-I and sample peak | #190, #191 (Ryan wants them before the private beta) | Medium |
| 11 | Plans, sign-up and seats | Everyone; the going rate is $8 to $15 a month, Samply $5 | Needed before a public beta, not a private one | #143, #144, #153, #19 | Large |

### Two gaps added after the first draft (Ryan, 2026-12-03)

Neither was ranked in the table above; the first was folded into gap 11 and the second was missed. The research
says little about either, so the "who has it" cells are thin.

| Gap | Who has it | Why it matters | Covered by | Size |
|---|---|---|---|---|
| Inviting engineers to a workspace | Pibox, Mixup and Dropbox Replay, per seat; the small flat-priced tools' pages don't say | Every Mixdown studio is one person, so a two-person studio shares a login. Roles are already decided (ADR 0012); the invite path needs an ADR amendment because accounts are invite-only | #19 (later) | Large |
| Reviewers registering an account | Opusonix in part (an account is made behind the scenes); no tool in the research verifies who approved | A guest is one browser session: on another device their comments, review and project access are gone. An account would also let the approval record name a verified reviewer | #434 (later, needs an ADR), with #188; before the public beta (#146) | Large |

## Where Mixdown is level or ahead

Five things are done at least as well as anything in the research, and none is advertised yet.

- **One review, one email.** The client goes through the whole project, marks each track and submits once. Mixrounds
  comes closest with rounds; the others approve track by track.
- **Reviews that arrived elsewhere still count.** The studio can record a review a client sent by text or email,
  labelled as recorded (#178). The research names no tool that does this, and it answers the practitioners' complaint
  that feedback still arrives by email.
- **The record.** Name, time, version and file hash, printable, kept after a withdrawal, and the client can see it
  too. Only Soneam matches it.
- **Loudness matching that shows its working.** The panel gives the target, each version's level and the gain
  applied. ClearMix shows an offset; the others only a toggle.
- **Lossless by default, in the browser, on a phone.** Dropbox Replay and Frame.io transcode; Mixup caps the free
  tier; Samply leans on an iOS app.

## Areas of opportunity

Nine options, ordered by how well each fits the position "send a mix, get a clear answer, and always know what's
next". A to C fit the current position and together finish the loop. D is bet 2 in the positioning doc, still
undecided.

| Option | What it is | Why it's open | What we already have | Rough size | Where it would go |
|---|---|---|---|---|---|
| A. Whose turn | Stage and next step on every project, "your turn" sorted first, an unmissable all-approved state | In Ryan's hands-on trial little changed for the engineer when a project was fully approved | Per-track status, the all-approved email, the Projects list | Medium, needs mockups | #229 |
| B. Delivery tied to the approved file | Release sends the approved version by default, names the file by its hash from the record, and asks "Free download" or "Require payment" as one visible choice, with "mark as paid" by hand before any card checkout | Soneam's release follows the current version and hides the free option behind an empty line item; budget clients pay by bank transfer | Approved kept apart from current, SHA-256 on every upload, the record | Large | #357, then #103, #94, #361 |
| C. One record from first mix to final files | Add release and downloads to the approval record: who approved which file, when it was released, who downloaded it | Soneam has the approval half; nobody in the research joins it to delivery | The approval record | Small once B exists | #360, #235 |
| D. Several voices, one list | Group notes by person, mark duplicates and opposite asks, let one person rule on them | Solved by policy ("send one email"), not software; Mixrounds and Filepass only partly | Named guests on comments, the Open list across versions | Large, needs a design and an ADR | #157, epic #13 |
| E. Feedback from outside, brought in | Extend "record a review" to pasted texts and emails becoming timestamped notes | Practitioners still use email, and no other tool here accepts outside reviews | Record a review (#178) | Medium | #433 (later); near #13 |
| F. The cheap expected set | Download switch, password, expiry, replies, earlier notes as pins, marker export | Each is a row where Mixdown says No and most others say Yes | The link settings card, the Open list | Small each | #266, #427, #428, #429, #430 |
| G. Say what's already good | Home and marketing pages that lead with one review, the record, lossless, and fair loudness | The five strengths above are invisible to a visitor today | The features themselves | Small | #378, #152 |
| H. "Hear it as released" previews | Preview a version at a streaming service's level, including a Bandcamp mode (Bandcamp applies no normalization) | Soneam previews streaming targets; none offers a Bandcamp mode | Loudness numbers stored per version | Medium | Epic #423 (#424 to #426) |
| I. A per-project pass | Pay per record instead of per month | Not found anywhere; engineers churn between projects | Nothing yet | Part of the pricing spike | #143 |

One caution on B: since every listener streams the original, a lock is only real if clients hear a different copy
until release. That trade against lossless listening is the main question in #357, and it should be answered before
the download switch (gap 2) is built. Password and expiry don't depend on it.

## Gaps to leave alone

Ryan agreed with this list on 2026-12-03, so no work is planned on it. These rows say No on purpose, per the positioning doc's "won't do" list and the landscape doc's de-prioritise list.

- **DAW plugin and native apps.** Costly to build and keep working; the app-based tools have the worst reviews. A
  marker export covers most of the need.
- **Revision rounds, contracts, invoices, CRM.** Another tool's core, ruled out on 25 Nov.
- **A race on mastering stats, DDP, verification links, checkout options.** Plain versions only (#190).
- **AI feedback-to-tasks as specced.** Opusonix and Mixrounds already ship it. It only earns a place as part of
  option D.
- **Per-person roles and designated approvers.** Dropped with ADR 0020; Mixdown records who approved and leaves the
  politics to the band.

## Decisions on the options (Ryan, 2026-12-03)

The first draft of this section listed options for the next sprint reviews. Ryan decided them the same day:

- **Gap 1 and options B and C feed spike #357**, already in Sprint 10: release the approved file, explicit free or
  paid, manual "mark as paid" first, and the lossless question above.
- **Link controls before the private beta:** password and closing date (#428) now; the download switch (#427) once
  #357 says what a switch can promise.
- **Replies (#266) promoted** from p3 to p2.
- **#229 (whose turn) comes after the Delivery work**, not before or with it.
- **Before the private beta too:** range comments (#139), reference compare (#141) and gapless album playback (#432).
- **Before the public beta:** reviewer accounts (#434). The public beta removes the invite, which is the main
  difference between the private and the public beta, so #434's ADR is decided with the open signups ADR (#146).
- **Stay later:** voice notes and AI summaries.
- **"Gaps to leave alone" agreed:** no work on that list.

Stories filed from this doc, each filed as `later` with no priority (the decisions above then moved #427, #428 and
#432 to before the private beta and #434 to before the public beta): #427 download switch, #428 link password and closing date,
#429 open notes as pins, #430 marker export, #431 client upload link, #432 gapless album playback, and #433 for
option E, and #434 for reviewer accounts. The stories behind the other options (#229, #357, #103, #360, #157, #266, #143, #423, #378, #152, #19) each
got a note pointing here, and the pre-beta items are on the private beta epic (#145).
