# #505 File info: format, sample rate, bit depth, channels

- Date: 2026-12-04 (Sprint 11, epic #472, pulled in at Ryan's ask; ADR note and mockups only, no app code)
- Status: **approved by RG 2026-12-04**: every recommendation (A, widen, bit rate)
- Builds on: the Stats panel as built in #190 (plain labels until #492), the #226 B card, #227's what's-playing tag,
  and `docs/design-system.md`. Both themes, desktop and phone (390 px).

## Decisions for RG

| # | Question | Options | Decided (RG, 2026-12-04) |
| --- | --- | --- | --- |
| 1 | Where does it show? | **A** a FILE group at the top of the Stats panel; **B** a file line on the details row (`48 kHz · 24-bit · Stereo`), always visible | **A**: one click away is fine for a check you make once per version, and the card stays as calm as #398 left it. B makes every card, for every listener, a line taller on a phone. |
| 2 | How is it stored? | **Widen** `source_sample_format` / `source_bits` to every WAV, AIFF and FLAC, and add `sample_rate` and `channels` for every format, plus `bit_rate_kbps` for MP3, AAC and M4A; or **four new columns** beside them, leaving `source_*` to the AIFF copy | **Widen**: one place says a file's depth, and the AIFF copy's checks keep reading it. Details in ADR 0010, "File info". |
| 3 | MP3, AAC and M4A have no bit depth | **Bit rate (average)** in its place: audio bytes over length, tags and artwork left out; or leave the row out | **Bit rate**: 128 vs 320 kbps is the lossy version of the same delivery mistake. |

Not questions (they follow earlier decisions): clients see the same panel (ADR 0010, #190); versions uploaded before
#505 say "Not measured" with no backfill (#190 option A); the format row comes from `mime_type`, so it's known for every version.

## Frames

- **A, studio, desktop** ([dark](505-a-studio-desktop-dark.png), [light](505-a-studio-desktop-light.png)): the panel
  open with FILE first. The new rows are tinted only to show what's new.
- **A, client, phone** ([dark](505-a-client-phone-dark.png), [light](505-a-client-phone-light.png)).
- **A, every case** ([dark](505-a-states-dark.png), [light](505-a-states-light.png)): 24-bit WAV, 32-bit float WAV,
  16-bit FLAC 5.1, MP3, M4A mono, uploaded before #505; and the wording rules.
- **B, studio, desktop** ([dark](505-b-studio-desktop-dark.png), [light](505-b-studio-desktop-light.png)) and
  **phone** ([dark](505-b-studio-phone-dark.png), [light](505-b-studio-phone-light.png)): the file line, outlined.

## How the mockups were made

`mock.html` (static HTML with the design system's tokens, as `docs/specs/190-mastering-stats/`), shot in both themes
by `node docs/specs/505-file-info/scripts/shoot.mjs` (Playwright). The meter bridge is drawn still, for context.

Not checked: a 320 px phone.
