# Research: Mixdown competitive landscape, opportunities and differentiators (2026-11-21)

**Supersedes** `2026-11-competitive-analysis.md` (the 2-hour pass). That doc's "Gaps Mixdown could own"
section is out of date: four of its five gaps are already shipped elsewhere (see "Gap assessment").

**Method and limits.** Deep research pass, public pages read 19–21 Nov 2026. Vendor pricing and feature
pages were read directly where possible. **Not done:** no trial accounts or in-app UX testing; customer
voice is Gearspace-only (some threads 2014–2021), with no Reddit, App Store or Product Hunt quotes. "Vendor
claim" = vendor's own page or comparison post; "third-party" = review sites/aggregators, often stale. "Not
found" means the pages read didn't say, not that the feature is absent. See "Still to verify" at the end.

## Short answer

The core loop (timestamped client comments, versions, approval, loudness matching, pay-to-download) is
standard across at least eight engineer-focused tools, most completely **Soneam** ($8/mo yearly). Shipping
parity features gives Mixdown no defensible position. The best opening is narrower: **mix approval for
bands**: many-stakeholder feedback consolidation, a clean "approved vs. current" version model (superseded 2026-11-23: parity with Soneam, see
`docs/positioning.md`), and
album/sequence approval for reference-heavy indie and psych records. The market is small (whole-category
TAM in the low tens of millions of dollars), so Mixdown's value is highest as a tool for Ryan's own
practice and as a portfolio piece, then as a niche product.

## Key findings

1. **The engineer-tool tier matured fast in 2025–2026.** New or newly active: Mixrounds (private beta),
   Soneam (frequent changelog), ClearMix, Mix Revision (mixre.vision), MixMaster Pro Client Revisions,
   EchoJay, continuo.fm, Hummify, Mixbrite, Aliada, Feedtracks, Audome. Mostly 1–2 person products that
   market through SEO "vs." pages.
2. **Incumbents are leaning in.** Dropbox put Replay on its main plans page with 3 months free (15 Oct
   2026, per UsagePricing). Pibox sells AI credits and an MCP server. Mixup is bundled into Puremix's
   education membership. LANDR acquired Reason Studios (announced 6 Jan 2026, Music Business Worldwide).
3. **Practitioners stay skeptical.** Gearspace moderator psycho_monkey: "7 years later and I'm still
   emailing MP3s for comments." Email, Dropbox and WeTransfer remain the default; adoption has to beat free.
4. **The pain is social more than technical.** Notes scattered across texts/email/DMs from different band
   members; lossy Dropbox playback; version confusion; getting paid; clients who can't use DDP players.
   Tools solve the technical half; "four band members, four opinions" is handled by policy, not software.

## Landscape map

| Category | Products | Relevance |
|---|---|---|
| A. Engineer-focused review + approval + delivery | Soneam, Mixrounds, ClearMix, Filepass, Opusonix, Mix Revision, Pibox, Mixup, Samply, MixMaster Pro, Aliada, Feedtracks, Audome, Fidbak, Stacktune, continuo.fm, Hummify, Mixbrite, Highnote | Head-on: same buyer (engineer pays), same loop |
| B. General creative review add-ons | Dropbox Replay, Frame.io, Box | Substitute when the engineer already pays for storage; weak on audio (Frame.io previews audio as a 128 kbps AAC proxy, per Soneam citing Frame.io docs) |
| C. Plain file sharing | Email, Dropbox/Drive/iCloud links, WeTransfer, SoundCloud/Bandcamp private, FTP | The real competitor: free and familiar |
| D. Pitching / catalog | DISCO, DropCue, Wavekit, ReelCrafter, Bridge.audio, Byta, Songbox | Different job (sync, analytics) |
| E. Real-time sessions | Audiomovers Listento, Source-Connect, LANDR Sessions, Sessionwire, Evercast, Avid Cloud Collaboration | Complementary |
| F. Creation platforms | LANDR, BandLab, Splice, Soundtrap, Trackd | Potential entrants |
| G. AI mix/master and AI feedback | LANDR, eMastered, iZotope Ozone, EchoJay, MixMaster Pro "Maya", Mixrounds AI, Opusonix NLP tasks, Pibox AI | Compete for the "AI" story more than the review job |
| H. Hiring marketplaces | SoundBetter (Spotify), AirGigs, Fiverr, Vocalizer | Distribution channel |

## Competitor profiles

### Soneam (soneam.com): closest match to Mixdown's roadmap
- Founder Taka, a software developer who masters on the side; very similar to Ryan's profile.
- One review link; point and range notes; browser voice notes; statuses open / in progress / resolved;
  open notes carry to the next version at the same timestamps.
- Approval is a separate button: typed name, UTC time, version, SHA-256 checksum; printable, withdrawable,
  audit trail; public verification link on Pro.
- LUFS + true peak per version; Fair Loudness A/B on every link; streaming/codec loudness previews.
- Payment lock: manual one-click unlock on every plan including Free; engineer's own Stripe on Pro; no fee.
- Client upload links up to 50 GB; DAW marker export on Pro.
- Pricing: Free (5 GB, 3 versions/track, releases up 30 days at a time); Pro $10/mo ($8 yearly, 500 GB);
  higher tier $20 ($16). Flat, not per seat.
- **Gap:** "A released track follows its current version": delivery is tied to *current*, not *approved*.
  Exactly what #90 addresses.
- Distribution: SEO via free tools (loudness meter, A/B tool, "Spotify check") and guides.

### Mixrounds (mixrounds.com)
- "Client studio and back-office for freelance mix & master engineers." Invite-only private beta.
- Timestamped and range notes; no-account portal; A/B at same playhead; "latest mix only" control.
- Revision rounds counted against a click-to-agree contract, extra rounds billable; Stripe invoicing,
  intake/CRM, stem and master delivery; notes export as .mid markers, CSV, text.
- AI "feedback translator" (client words → mix moves), round summary/punch list, scope-creep flags.
- Pricing at launch: Starter free (1 project, 5 GB); Notes $10 ($8); Indie $15 ($12); Pro $29 ($24).
  Founder prices $7–15 for first 100. Per account.

### ClearMix (clearmix.cloud)
- Mix + reference; client A/Bs at matched loudness against the reference; notes tagged with listening
  environment (car, headphones, monitors, phone). Approval unlocks hi-res master and stems. No login.
  Pricing not captured.

### Filepass (filepass.com)
- Founder Brian Hood, career mixer. Lossless WAV streaming, comments become a to-do checklist, per-member
  names, daily digests. Stripe/PayPal paywall unlocks downloads.
- Deleting a version deletes its comments (Tape Op #140).
- Part-Time $19/mo yearly ($24 monthly, third-party); Pro $39 yearly ($49 monthly, third-party). No free
  tier, 14-day trial. Most expensive, strongest press credibility.

### Opusonix (opusonix.com)
- Text and voice comments, voice auto-transcribed; client references or streaming-target loudness A/B.
- NLP turns comments ("fix vocals by Friday") into tasks with due dates (Bedroom Producers Blog, Oct 2025);
  kanban, calendar, album planner, TSV/MIDI marker export. Clients join with name (account created behind
  the scenes). Sold as a lifetime deal on StackSocial-type stores.
- **Most direct overlap with the Week 5 AI feature.**

### Mix Revision (mixre.vision)
- One plan, $29/mo, 14-day trial. Review links + automatic task checklist; AAX/AU/VST3 plugin shows tasks
  in the DAW; persistent review URLs; read-only after trial while client links keep playing.

### Pibox (pibox.com)
- Free (2 seats, 2 projects, 1 GB, no lossless); Pro $10/user ($8 yearly), 250 GB, lossless, download
  prevention, 1,000 AI credits/mo, MCP server; Team $20/user ($16), 1 TB, custom statuses; AI add-ons
  +$15/+$30. Works inside Pro Tools, Cubase, Nuendo, Resolve. Team/post oriented, per seat.

### Mixup (mixup.media, pureMix)
- Free (10-day expiry, 10 GB, DAW plugin, apps, level matching, 48/16 streaming); Starter $15/user (no
  expiry, 5 members, passwords, AI transcription); Team $20/user (approval workflow, 96 kHz, spatial).
- Bundled into Puremix Complete. Launched May 2021. App Store complaints about mobile stability.

### Samply (samply.app)
- Lossless, gapless sharing; strong with mastering engineers. Indie $5/mo (unlimited versions, download
  prevention, passwords, listener insights, 1 TB); Pro $28/mo (Atmos, ID3, watermarking, upload portal,
  5 TB, Zapier); Basic free (4 GB, third-party). iOS in-app pricing differs.
- iOS 5.0 from 1.8K ratings; founded 2019, Cambridge MA, 2–10 staff. Funding reported inconsistently
  ($100K pre-seed per CB Insights vs $1.0M seed per Dealroom).
- SoundFlow imports Samply comments into Pro Tools as markers. Gearspace users praise its paywall and
  gapless playback; free tier forces payment just to disable downloads.
- Competitor blogs (Aliada, Audome) claiming Samply lacks versions/paywall contradict Samply's own page.

### Dropbox Replay
- Add-on $10/user/mo yearly ($12 monthly), requires Dropbox Plus+. Carries unresolved comments across
  versions. "Already paid for" for Dropbox users. Engineers complain Dropbox playback transcodes and
  "sounds terrible when streaming."

### Frame.io (Adobe)
- $15–25/member/mo; free 2 GB. Audio preview is a 128 kbps AAC proxy (vendor claim via Soneam). Only a
  substitute for engineers already doing picture work.

### Adjacent
- **LANDR:** $10/master or Studio $13–25/mo bundling mastering, distribution, plugins, Sessions. Bought
  Reason Studios. Threat is commoditising mastering, not review.
- **DropCue:** sync pitching, per-listener analytics, ALT-mix nesting. Different job.
- **EchoJay / MixMaster Pro:** AI mix analysis adding client notes ("Action Items"). AI analysis vendors
  moving toward review.
- **Long tail:** continuo.fm, Hummify, Wavekit, Fidbak, Stacktune (loudness matching off by default),
  Mixbrite (free iOS app).

## Feature matrix

✓ shipped per vendor/primary source · ◐ partial · — not found · ? not checked

| Feature | Mixdown (planned) | Soneam | Mixrounds | ClearMix | Filepass | Opusonix | Mix Revision | Pibox | Mixup | Samply | Replay |
|---|---|---|---|---|---|---|---|---|---|---|---|
| No-account client comments | ✓ built | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Range comments | ? | ✓ | ✓ | ? | — | ? | ? | ✓ | ? | ? | ? |
| Versions + A/B | Wk 3 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Notes carry across versions | — | ✓ | ◐ | ? | ◐ (lost on delete) | ? | ? | ? | ? | ? | ✓ |
| Resolve / task checklist | Wk 3 | ✓ | ✓ | ? | ✓ | ✓ | ✓ | ✓ | ? | — | ✓ |
| Explicit approval record | #93 | ✓ checksum | ✓ rounds | ✓ | ◐ | ◐ | — | ✓ | ✓ Team | — | ✓ |
| Approved ≠ current, permanent link | #90 | ◐ | ◐ | ? | — | — | ◐ | ? | ? | ? | — |
| Loudness-matched playback | #91 | ✓ default | — | ✓ | — | ✓ | — | ? | ✓ | ✓ | — |
| Client reference compare | — | ◐ | — | ✓ | ◐ | ✓ | — | ? | ? | ? | — |
| Payment-gated download | #94 | ✓ | ✓ | ◐ | ✓ | — | — | — | — | ✓ | — |
| Link roles / download control | #85, #92 | ◐ | ✓ | ? | ✓ | ? | ? | ✓ | ✓ | ✓ | ◐ |
| Albums / gapless | #89 | ? | ? | ? | ? | ✓ | ? | ✓ | ◐ | ✓ | — |
| DAW plugin / markers | — | markers | markers | ? | — | markers | plugin | ✓ | plugin | SoundFlow | — |
| Voice notes | Wk 5 | ✓ | ? | ? | — | ✓ | ? | ? | ◐ | ? | ? |
| AI feedback → tasks | Wk 5 | — | ✓ | — | — | ✓ | — | ◐ | ◐ | — | — |
| Native mobile app | web | web | web | web | ? | web | web | ✓ | ✓ | ✓ iOS | ✓ |
| Multi-stakeholder consolidation / conflicts | — | — | ◐ | — | ◐ | — | — | — | — | — | — |

## Pricing (USD; engineer pays, clients free everywhere)

| Product | Free | Entry | Upper | Model | Source |
|---|---|---|---|---|---|
| Soneam | 5 GB, 3 versions/track | $10 ($8 yearly) | $20 ($16) | Flat | Vendor, Nov 2026 |
| Mixrounds | 1 project | $10 ($8) / $15 ($12) | $29 ($24); founder $7–15 | Per account | Vendor; beta |
| Samply | Basic 4 GB (third-party) | $5 | $28 | Flat | Vendor |
| Pibox | 2 seats, 1 GB | $10/user ($8) | $20/user ($16) + AI | Per seat | Official page |
| Mixup | 10 GB, 10-day expiry | $15/user | $20/user | Per seat | Official page |
| Filepass | 14-day trial | $19 yearly / $24 monthly | $39 / $49 | Flat | Tape Op + third-party |
| Mix Revision | 14-day trial | $29 | — | Flat | Vendor |
| Dropbox Replay | few files on Basic | +$10/user on Plus+ | — | Per-seat add-on | Third-party citing Dropbox |
| Frame.io | 2 GB | $15/member | $25/member | Per seat | Soneam (vendor claim) |
| LANDR | previews | $10/master or $13/mo | $25/mo | Per track / sub | Third-party |
| ClearMix, Opusonix | ? | not captured | | | |

Going rate for a solo engineer is **$8–15/month**; Samply's $5 sets the floor. Indie challengers have
converged on flat pricing, so "no per-seat" is no longer a differentiator.

## Customer pain points

| Pain | Evidence | Solved by |
|---|---|---|
| Notes scattered across channels and members | Tape Op: bandmates "will email you from four different accounts"; Gearspace on Dropbox + "random emails" | All review tools, if clients are trained |
| Conflicting notes from band members | Gearspace: "insist that mix notes come in a single e-mail"; MixMaster Pro: "assign one decision-maker" | **Nobody in software** |
| Lossy playback | Gearspace: "Dropbox sounds terrible when streaming" | Samply, Soneam, Filepass, Pibox Pro |
| Version confusion | Gearspace: Dropbox version subfolders "terribly cumbersome" | All category-A tools |
| Getting paid | Gearspace: send 320k MP3, keep the WAV until paid | Filepass, Soneam, Samply, Mixrounds |
| Album/mastering approval | Gearspace: clients "cannot figure out how to use the DDP player" | Samply (gapless), partly others |
| Free-tier traps | Gearspace on Samply free tier: "For me iCloud is doing fine" | — |
| Vague feedback, references | Vanka et al., arXiv 2309.03404 (2023): expectations set via reference songs and semantic terms | ClearMix/Opusonix reference A/B; Mixrounds AI |
| "Louder is better" | Vendor content and Bedroom Producers Blog (2021); no first-hand forum quote found | Soneam, Mixup, ClearMix, Opusonix |

What engineers actually use (Gearspace): Dropbox/WeTransfer/FTP for files, email for notes. Samply is the
most-praised dedicated tool, Filepass the most credible in press.

## Market sizing (order of magnitude)

- Anchors: BLS 16,900 US sound engineering technician jobs (2024), ~1% projected growth; OEWS May 2025
  counts 13,080 employed (excludes most freelancers). SoundBetter had 180,000+ registered users in 176
  countries at Spotify's 2019 acquisition.
- Assumptions: 50k–150k people worldwide earn meaningful income mixing/mastering remotely; 30–50% would
  ever pay; ARPU $100–180/yr.
- **TAM** ≈ $5M–27M/yr. **SAM** (English-speaking freelancers working with rock/indie/alt bands, ~15–25%)
  ≈ $1M–6M/yr. **SOM (3 yrs)** 150–600 paying engineers ≈ $18k–72k ARR.
- Lifestyle/indie-SaaS market, 15+ competitors, price compression toward $5–10. Churn drivers: project
  seasonality, clients refusing to switch, comparison with free iCloud.

## Niche angle: shoegaze / psych / neo-psych clients

Inferences from evidence plus genre norms; **validate with real clients**.
- Bands of 3–6 with no single leader: the conflicting-notes problem is at its worst.
- Reference-heavy, texture-language feedback ("more wash", "make the reverb bloom"): pin a reference and
  timestamp beside each note.
- Album-as-a-whole records (segues, crossfades, drones): gapless **sequence approval** matters.
- Bandcamp applies no normalization (per Soneam's loudness table), so a streaming-normalized preview
  misleads; add a "Bandcamp / as released" preview.
- Vinyl/cassette: side splits, premasters, DDP/WAV deliverables; a browser side A/B preview plus a
  checksummed deliverables manifest serves DIY labels.
- Budget clients: manual "mark as paid" (Venmo/bank) fits better than card-only.

## Gap assessment (vs. the earlier doc)

| Planned gap | Status Nov 2026 | Verdict |
|---|---|---|
| Separate current vs approved, one permanent link (#90, #93) | Soneam releases follow current; Mixrounds "latest mix only"; Mix Revision persistent URLs; no explicit approved pointer found | **Partially open**; narrow but cheap to own. **Superseded 2026-11-23:** Soneam's help page (make-client-approval-a-step) shows the approved version beside the review link while the player plays current, so this is parity (`docs/positioning.md`) |
| Feedback survives versions | Soneam, Dropbox Replay | Covered (parity) |
| Approval unlocks delivery + payment, manual mark-paid (#94) | Soneam, ClearMix, Filepass, Mixrounds | Covered (parity) |
| Loudness matching on by default (#91) | Soneam, Mixup, ClearMix, Opusonix | Covered; Bandcamp preview adds niche value |
| Browser-only, fast on phones | Most challengers | Covered (parity) |
| Week 5 AI: voice memo → task list | Opusonix, Mixrounds, Mixup, Pibox | **Not differentiated as specced** |

## Recommendations (prioritized)

1. **Position as "mix approval for bands":** "Five band members, one punch list, one approved mix."
2. **Week 3: band identity in versions and resolve.** Name + optional role on first open (still no
   account), per-member colors, a decision-maker flag per project (extends #85: only the approver role
   can approve).
3. **Week 5 AI reframed: band notes → one de-conflicted punch list.** Accept browser voice notes plus
   uploaded phone/WhatsApp memos and pasted texts/emails; transcribe, pin to timestamps, cluster
   duplicates, **flag conflicts** (drummer: vocal up at 2:14 / singer: vocal down at 2:10) and route them
   to the decision-maker. No one found does multi-stakeholder conflict detection; also the stronger
   portfolio demo.
4. **Ship #90 + #93 together as the approved pointer.** Permanent link plays current; approved badge and
   download stay pinned until re-approval; record name, role, time, version, checksum; show "approved v3,
   current v4 (not yet approved)."
5. **Week 4 pricing:** flat ~$8–12/mo, usable free tier, and consider a **per-project pass (~$5–10/record)**
   for seasonal engineers (none found). Don't compete on storage. Manual mark-paid first, Stripe later.
6. **#89 albums for the psych/shoegaze record:** gapless, crossfade-accurate sequence playback; sequence
   approval as its own object; vinyl side timing view; Bandcamp no-normalization mode (extends #91).
7. **#91 loudness:** on by default, minimal effort, one-click "hear it as released."
8. **Cheap parity:** DAW marker export (.mid/CSV), client upload link for references/stems, email digests.
   Skip a DAW plugin.
9. **Distribution:** dogfood with Ryan's own clients (Week 4) and use real band-conflict cases as content;
   one or two free niche browser tools (Bandcamp vs Spotify loudness previewer, vinyl side-length checker);
   honest posts in Gearspace "how do you share mixes" threads and DIY label communities; later, profile
   links for SoundBetter/AirGigs sellers.
10. **Portfolio framing (Week 6):** direct-to-R2 uploads, RLS multi-tenancy, the approval-integrity model,
    and the conflict-detection LLM pipeline.

**De-prioritize:** native apps, DAW plugins, real-time sessions, contracts/CRM, video review.

## Threats

- **Commoditization:** 15+ tools, $5–10 floor, fast-moving SEO competitors; any feature can be copied in
  weeks. Defensibility comes from niche focus, Ryan's network and community credibility.
- **Incumbent bundling:** Dropbox promoting Replay; Mixup bundled with Puremix; Pibox adding AI/MCP; LANDR
  could add review to Studio. Frame.io unlikely to optimize for audio.
- **The free default:** email + Dropbox/iCloud are "good enough" for many pros; clients resist new tools.
- **Weak lock-in both ways:** engineers churn per project and expect portability.
- **AI erosion:** AI mastering and mix analysis may shrink the low-end paid work most likely to adopt
  cheap tools.

## Still to verify

- **In-app behavior**: trial Soneam (free) and Mixrounds (invite-only) to confirm the approved-vs-current
  and multi-member gaps before building on them.
- **Customer voice** beyond Gearspace: Reddit r/audioengineering, App Store reviews, Product Hunt.
- Pricing for ClearMix and Opusonix; Filepass monthly prices (third-party).
- Not checked at all: Boombox, Soundtoggle, Notetracks, Vocalfy, Trackd, Muse, Music Gateway,
  StemDrop-type tools, eMastered, iZotope, Audiomovers, Source-Connect, Avid, Splice, BandLab. Absence from
  the matrix is not evidence they lack features or no longer exist.
- The niche section and market sizing are inference and assumption.

## Sources

- Soneam: https://soneam.com/mixing-engineer-review-approval/ ; https://soneam.com/fair-loudness/ ;
  https://soneam.com/guides/streaming-loudness-targets/ ; https://soneam.com/guides/loudness-metering-explained/ ;
  https://soneam.com/compare/frameio-for-audio/ (vendor claim)
- Mixrounds: https://www.mixrounds.com/ ; https://www.mixrounds.com/pricing ;
  https://www.mixrounds.com/guides/limiting-revision-rounds ; https://www.mixrounds.com/guides/how-to-send-mixes-to-clients ;
  https://www.mixrounds.com/vs/mix-revision ; https://www.mixrounds.com/vs/pibox (vendor claims)
- ClearMix: https://clearmix.cloud/
- Filepass: https://tapeop.com/reviews/gear/140/filepass-file-sharing-utility ; https://blog.audome.com/filepass-vs-samply/ (competitor)
- Opusonix: https://opusonix.com/manage-mix-revisions/ ; https://opusonix.com/2025/10/27/how-to-manage-mix-projects-efficiently-and-keep-clients-happy/ ;
  https://opusonix.com/2026/08/29/why-letting-clients-a-b-test-gets-you-better-feedback-on-mixes/ ;
  https://opusonix.com/2026/05/05/bridging-the-gap-when-client-feedback-doesnt-match-what-you-hear/ ;
  https://bedroomproducersblog.com/2025/10/29/opusonix/ ; https://shop.talkingpointsmemo.com/sales/opusonix-pro-lifetime-subscription
- Mix Revision: https://mixre.vision/
- Pibox: https://pibox.com/pricing/
- Mixup: https://mixup.media/en/pricing ; https://www.puremix.com/pricing ; https://bedroomproducersblog.com/2021/05/25/puremix-mixup/
- Samply: https://samply.app/pricing ; https://apps.apple.com/us/app/samply-listen-share/id6463439253 ;
  https://app.dealroom.co/companies/samply_1 ; https://www.cbinsights.com/company/samply/financials ;
  https://aliada.io/blog/filepass-vs-samply-vs-aliada (competitor) ; https://blog.audome.com/audome-vs-samply/ (competitor)
- Dropbox Replay: https://www.usagepricing.com/blueprint/dropbox ;
  https://www.usagepricing.com/blueprint/activity/dropbox-2026-10-15-add-ons-three-months-free ;
  https://shade.inc/blog/frame-io-vs-dropbox-replay (competitor) ; https://voicedeck.io/dropbox-replay-alternative/ (competitor)
- Adjacent: https://dropcue.app/blog/dropcue-vs-mixup-vs-boombox ; https://www.softwareadvice.com/product/539342-Dropcue/ ;
  https://www.echojay.ai/ ; https://mixmasterpro.io/client-revisions ; https://mixmasterpro.io/articles/guide-to-collaborative-mix-approvals ;
  https://en.wikipedia.org/wiki/LANDR ; https://www.landr.com/online-audio-mastering ; https://fast.io/resources/best-ai-mastering-tools-2026/
- Gearspace: https://gearspace.com/threads/how-do-you-share-mixes-notes-with-a-client.936542/ (and page-2) ;
  https://gearspace.com/threads/how-do-you-share-mixes-with-a-client.936532/ ;
  https://gearspace.com/board/mastering-forum/1350865-dropbox-playback-distortion.html ;
  https://gearspace.com/threads/lossless-mix-sharing-tool.1466241/ ;
  https://gearspace.com/threads/internet-player-for-sharing-listening-to-an-album.1414876/ ;
  https://gearspace.com/threads/non-payers.776162/ ;
  https://gearspace.com/board/so-much-gear-so-little-time/1281105-how-let-bands-hear-view-your-mix-but-not-download.html ;
  https://gearspace.com/threads/a-new-way-of-sending-refs.1370909/
- Market: https://www.bls.gov/OOH/media-and-communication/broadcast-and-sound-engineering-technicians.htm ;
  https://jobbls.com/salary/sound-engineering-technicians
- Research: Vanka, Safi, Rolland, Fazekas, arXiv 2309.03404 (2023)
