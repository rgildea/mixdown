# #141 Reference tracks: the A/B button and the References group

- Date: 2026-12-12 (spike #141, Sprint 14; mockups only, no app code). Design is allowed for spikes (RG, 2026-12-12),
  despite the design freeze.
- Builds on: the track page as it is (two panes at 1280, #471; player card #226; live meter #526; picker #142), both
  themes. Decision: B, per project ([ADR 0030](../../adr/0030-reference-tracks.md), write-up
  [docs/spikes/2026-12-12-reference-tracks.md](../../spikes/2026-12-12-reference-tracks.md)).
- Nothing moves on the page: one button joins the picker's row, and the picker's menu gets one more group.

## 1. The A/B button (story 1, no migration)

**A/B** sits right after the version picker and names where it goes: `A/B v2`. Pressing it (or `B` outside a text
field) flips to that version at the same spot, and the button then names the one you left (`A/B v3`). Before any
switch it goes to the version below the current one in the picker's order. It's hidden when there's nothing to flip
to (one version, no references). On a phone it shows the flip icon and the target only, so the version's name keeps
its room. Studio and client get the same button.

| | Desktop dark | Desktop light |
|---|---|---|
| v3 playing, A/B goes to v2 | [dark](ab-desktop-dark.png) | [light](ab-desktop-light.png) |

## 2. The References group (story 2)

The picker's menu lists the versions as today, then **N references · whole project** with one line on who can hear
them, then each reference: a `REF` tag, the name from the file's tags (artist – title, else the file name), the file
name small in mono (studio only, as for versions) and the date. **Add reference…** (studio) opens the file chooser
and the upload shows in the group like a version's; **Manage versions…** gets a References section with Remove. No
rename: the tags or file name are the name (one field fewer; a later ask if a studio wants one).

| | Desktop dark | Desktop light | Phone dark | Phone light |
|---|---|---|---|---|
| The picker open (studio) | [dark](menu-desktop-dark.png) | [light](menu-desktop-light.png) | [dark](menu-phone-dark.png) | [light](menu-phone-light.png) |

## 3. A reference playing

Picking a reference plays it from where you left it (its own playhead), with its own waveform, meter and stats. The
loudness readout shows the gain that matches it to the mixes (here −7.8 dB: a mastered song brought down to the
mixes' level). Download and Make current aren't offered; the comment box gives way to one line, and A/B goes back to
the version you came from. The client's page is the same, under their review card.

| | Desktop dark | Desktop light | Phone dark | Phone light |
|---|---|---|---|---|
| Studio | [dark](ref-desktop-dark.png) | [light](ref-desktop-light.png) | [dark](ref-phone-dark.png) | [light](ref-phone-light.png) |
| Client (Listen only link) | [dark](client-ref-desktop-dark.png) | | | |

## How the mockups were made

The real pages on the local stack, seeded by [`scripts/seed141.spec.ts`](scripts/seed141.spec.ts) (one track, three
synthetic versions from [`scripts/make-audio.sh`](scripts/make-audio.sh), a Listen only link), driven by
[`scripts/mock.mjs`](scripts/mock.mjs). v1 is a loud, limited file that stands in for a reference: picking it is a
real switch, so its waveform, playhead and matched gain are real, and its label is then rewritten as a reference; the
A/B button, the References group and the comment line are injected in the design tokens. Artists and titles are made
up; copy is a proposal in our own words.
