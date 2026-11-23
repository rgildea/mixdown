# Research: how competing mix review apps handle versions, approval, sharing and downloads (2026-11-21)

**Question (#86).** Competitors already ship several of our backlog items (current version, approval,
albums vs playlists, roles, download and payment gating, loudness matching). How do they solve them,
where do they fall short, and what should Mixdown copy, avoid, or own?

**Short answer.** The core loop (link → timestamped comments → engineer sees them) is table stakes:
every tool has it, and nearly all let clients comment **without an account**. The market splits into
two camps. General tools (Dropbox Replay, DISCO, Samply) are good at sharing but weak at the mix
workflow: no loudness matching, no real approval. A wave of small, engineer-focused tools (Mixrounds,
Soneam, ClearMix, Opusonix, Pibox) ship **loudness-matched A/B, explicit approval and
pay-to-download**, and are cheap ($7–$20/month, engineer pays). So none of these features is a moat
by itself; the opportunity is doing the whole loop **well and simply in the browser**, with a few
details nobody gets fully right (see "Gaps", below).

**Method and limits.** 2-hour timebox, public pages only, no trial accounts. Pages were read on
2026-11-21. Several sources are third-party listings or competitors' own comparison posts (marked);
treat their claims as unverified. "Not found" means the pages read didn't say, not that the feature is
absent. The "starred / current version" idea attributed to Mixup in our backlog was **not** found on
Mixup's public pages; it may only be visible in the app.

## Products looked at

| Product | What it is | Who it's for |
|---|---|---|
| **Mixup** (mixup.media, formerly Mixup.audio, by pureMix) | Review + sharing, DAW plugin, iOS app | Producers, engineers, post teams |
| **Samply** | iOS-first sharing app with waveform comments | Musicians, producers |
| **Pibox** | Review/approval for music + post, DAW plugin, AI assistant | Studios, post houses |
| **Filepass** | Lossless sharing with payment-gated downloads | Mix/mastering engineers |
| **Dropbox Replay** | Video/audio review add-on to Dropbox | Video editors first, audio second |
| **DISCO** | Catalog management + playlist sharing | Labels, publishers, sync |
| **Mixrounds**, **Soneam**, **ClearMix**, **Opusonix** | New, small mix-review tools for engineers | Mix engineers |
| Private SoundCloud links, WeTransfer, Google Drive | What clients use today | Everyone (from general knowledge, not re-checked) |

## Comparison

Legend: ✓ = public pages say yes, – = not found, ~ = partial / with caveats.

| | Version switching | Current version marked | Approved version marked | Loudness-matched A/B | Timestamped comments | Resolve | Replies | Approval | Grouping | Client needs account? | Download control | Payment gate |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Mixup | ✓ | – | ~ (approval on Team plan) | ✓ (level match) | ✓ | – | ✓ | ✓ (Team plan) | Playlists, folders, teamspaces | No (roles: view/edit/approve) | ✓ quality choice | – |
| Samply | ✓ | – | – | – | ✓ (+emoji) | – | ✓ | – | Projects, playlists | No (public/password) | ✓ on/off toggle | – (upload paywall) |
| Pibox | ✓ version chain, 1-click compare | – | ✓ status | – (shows LUFS / true peak) | ✓ (+ranges) | – | ✓ | ✓ Draft / In review / Needs revision / Approved, approver named | Projects, folders, playlists | No | ✓ master file, ZIP on Pro | – |
| Filepass | ✓ (deleting a version deletes its comments) | – | – | – | ✓ | ✓ | – | – | Projects | No (one link per band, no per-person rights) | ✓ | ✓ Stripe / PayPal, stream-only until paid |
| Dropbox Replay | ✓ keeps unresolved comments across versions; compare | – | ~ | – | ✓ | ✓ | ✓ | ~ (due dates) | Projects | No | ✓ on/off | – |
| DISCO | – | – | – | – | – | – | – | – | Playlists, library | No (password, expiry on Pro) | ✓ | – |
| Mixrounds | ✓ | – | ✓ per round | ✓ toggle | ✓ | ✓ | ✓ | ✓ "Approve" / "Request changes" per round, credited | Albums (gapless) | No (link + optional password) | ✓ original file | ~ "downloads after sign-off" |
| Soneam | ✓ | – | ✓ | ✓ "Fair Loudness", measures LUFS + true peak | ✓ (+ranges, voice notes) | ✓ open / in progress / resolved | ✓ | ✓ one version; typed name + time + SHA-256; withdrawable | Projects | No | ✓ | ✓ manual confirm (all plans) or Stripe auto-unlock (Pro), no fee |
| ClearMix | ✓ | – | ~ (approval unlocks master) | ✓ (shows dB offset), vs. commercial reference | ✓ (+listening setup: car, phone…) | – | – | ✓ approval unlocks hi-res master + stems | – | No | ✓ after approval | ~ |
| Opusonix | ✓ | – | – | ✓ level match or streaming target, client-controlled | ✓ (+voice memos, transcribed) | – | ✓ | – | – | – | – | – |
| SoundCloud private link | – (re-upload) | – | – | – | ✓ | – | ✓ | – | Playlists | Listen: no; comment: yes | ✓ toggle | – |
| WeTransfer / Drive | – | – | – | – | – | – | Drive: file-level | – | Folders | No | Always (the point) | WeTransfer has paid requests |

### Pricing and who pays

| Product | Price (public, may be stale) | Who pays | Mobile |
|---|---|---|---|
| Mixup | Free (10 GB, files expire after 10 days), Starter $15/user/mo, Team $20/user/mo | Engineer/team, per seat | iOS app (reviews cite crashes) |
| Samply | Subscription, prices not public on pages read | Uploader | iOS only, offline mode |
| Pibox | Free, Pro $10/user/mo, Team $20/user/mo (third-party listing) | Per seat | iOS |
| Filepass | $19/mo (256 GB), $39/mo (512 GB, branding), billed yearly (2021 review) | Engineer | – |
| Dropbox Replay | $10–12/user/mo add-on on top of Dropbox Plus+; free use capped at 4 files (competitor's post) | Account holder | – |
| DISCO | $10.80–$26.99/mo, billed yearly | Subscriber | iOS + Android |
| Mixrounds | Free beta; founder price $7–15/mo | Engineer | – |
| Soneam | Free (5 GB, 3 versions/track), Pro $8/mo yearly | Engineer | Browser on phone |

Nobody charges the client. In all the dedicated review tools read, clients listen and comment free, without an
account (a SoundCloud link needs an account to comment).

## Patterns worth noting

**Versions.** The common model is a per-song version chain; new bounces land on the same song. Two
details matter: Dropbox Replay carries **unresolved comments forward** to the new version, and Filepass
**deletes comments with their version** (an anti-pattern: feedback history is the point).

**Loudness-matched playback.** Every engineer-focused newcomer ships it, framed as fairness: "louder
sounds better", so clients pick the loud mix. Soneam measures LUFS and true peak per version and plays
versions at equal level; ClearMix shows the dB offset; Opusonix lets the client choose level-match or a
streaming target. General tools don't have it. This is now expected, not a differentiator.

**Approval.** Three shapes:
1. A status field (Pibox: Draft → In review → Needs revision → Approved, approver named).
2. Rounds (Mixrounds: each round ends in Approve or Request changes, credited to whoever pressed it).
3. A record (Soneam: one approved version per track, typed name + time + file hash, can be withdrawn,
   later approvals don't overwrite earlier ones).
All of them name **who** approved and **which file**; nobody verifies identity (anonymous links).

**Approval → delivery → payment.** The strongest workflow idea seen: approval or payment **unlocks**
the full-res download (ClearMix: approval unlocks master + stems; Soneam and Filepass: payment unlocks;
Soneam lets the engineer confirm a bank transfer by hand, so no Stripe is needed).

**Sharing.** One link, no client account, optional password and expiry, download on/off. Per-person
roles on a link are rare (Mixup's view/edit/approve is the exception); Filepass's "one link for the
whole band" means you can't tell who approved.

**Grouping.** Playlists (DISCO, Samply, Mixup) and albums (Mixrounds, with gapless playback). Mixup's
2021 review complained playlists aren't versioned and are awkward to edit.

**Comments extras.** Range comments (Pibox, Soneam), voice notes (Soneam, Opusonix), listening setup
tag (ClearMix: car / headphones / phone), and DAW import of comments as markers (Pibox, Mixup plugins).

## Recommendations for the backlog

| Issue | Recommendation |
|---|---|
| **#87** version picker | Per-song version list with instant switching that keeps the playhead position. Comments stay attached to their version (never deleted with it); show "N open comments on earlier versions" so feedback isn't lost (copy Replay's carry-forward idea, simply). |
| **#90** current version | Keep it: Pibox, Mixrounds and Soneam mark an approved version, but none of the pages read show a separate, engineer-chosen "current" version that a permanent link always plays. Make the share link open the current version by default, so engineers can send one link forever. **Superseded 2026-11-23:** Soneam's help page shows approved and current separately, so this is parity (`docs/positioning.md`). |
| **#91** loudness matching | Do it; it's now expected. Measure integrated LUFS (and true peak) per version at upload, apply gain at playback, show the offset in dB, let the listener toggle it. Builds on `docs/spikes/2026-11-21-loudness-waveform`. |
| **#93** approval | One approved version per song, recorded as who (display name), when, which version, with a "withdraw" option, and keep history instead of overwriting (copy Soneam). Show "Approved" on the version and the song list. Add "Request changes" as the other button so a round always ends in a decision (copy Mixrounds). |
| **#85** roles | Keep link roles simple: listen / comment / approve / download as switches on the share link, rather than per-person accounts. Workspace members: owner and member is enough for v1. Avoid Filepass's "one link, nobody identifiable": ask for a name before commenting or approving. |
| **#92** download | Download on/off per link; offer compressed (MP3) and full-res (original WAV). Full-res only of the approved or current version by default. |
| **#94** payment gating | Start with the cheapest version that works: "locked until the engineer marks it paid" (manual, Soneam-style), with approval as an optional unlock too. Stripe can come later; no one needs Mixdown to take a fee. |
| **#89** albums vs playlists | Albums: an ordered list of songs owned by the workspace, shareable with one link, gapless playback. Each entry points at the song (so it plays the current version), not at a fixed file, which avoids Mixup's "playlists aren't versioned" complaint. |

## What to avoid

- Deleting comments with a version (Filepass).
- Account walls or app installs for clients (Samply is iOS-only; Mixup and Samply app reviews complain
  about crashes and stalls). Browser-first is right for us.
- Per-seat pricing that punishes small studios ($15–20/user/mo for Mixup and Pibox).
- Feature sprawl (AI assistants, SSO, NLE integrations). Our v1 loop is small on purpose.

## Gaps Mixdown could own

1. **"Current" vs "approved" as two separate, visible ideas**, with one permanent link that always
   plays the current version. Several tools mark the approved version; none of the pages read show a
   separate current version. **Superseded 2026-11-23:** parity with Soneam (`docs/positioning.md`).
2. **Feedback that survives versions**: open comments from v2 visible (and resolvable) while listening
   to v3.
3. **Approval that unlocks delivery** (and, optionally, payment) in one flow, cheap enough that a
   freelancer's manual "mark as paid" works.
4. **Fair listening by default**: loudness matching on for clients, with the offset shown, so clients
   don't pick the loud mix.
5. **Browser-only, fast on a phone**: the client tools with native apps have the worst reviews.

## Sources

- Mixup: https://mixup.media/en ; https://musictech.com/reviews/plug-ins/puremix-mixup-audio-review/ (2021) ;
  https://apps.apple.com/us/app/mixup-audio/id6467115052 ; https://dropcue.app/blog/dropcue-vs-mixup-vs-boombox (competitor)
- Samply: https://samply.app (JS shell only) ; https://mwm.ai/apps/samply-listen-share/6463439253 (store aggregator)
- Pibox: https://pibox.com/ ; https://buzzsonic.com/resource/pibox-music-collaboration-app ;
  https://softwarefinder.com/collaboration-productivity-software/pibox (third-party pricing)
- Filepass: https://tapeop.com/reviews/gear/140/filepass-file-sharing-utility (2020/21 review; vendor site not read)
- Dropbox Replay: https://help.dropbox.com/installs/dropbox-replay ; https://shade.inc/blog/frame-io-vs-dropbox-replay (competitor)
- DISCO: https://disco.ac/pricing ; https://disco.ac/overview/sharing ;
  https://www.musicgateway.com/blog/music-supervision/disco-ac-review-a-guide-to-disco-music-service
- Mixrounds: https://www.mixrounds.com/ ; Soneam: https://soneam.com/mixing-engineer-review-approval/ ;
  ClearMix: https://clearmix.cloud/ ; Opusonix: https://opusonix.com/2026/08/29/why-letting-clients-a-b-test-gets-you-better-feedback-on-mixes/

**Not covered in the timebox:** trial accounts (none set up), Filepass's and Samply's current vendor
pages, Frame.io, Boombox, DropCue, Soundtoggle, and the in-app UX of version switching (only marketing
pages were read).
