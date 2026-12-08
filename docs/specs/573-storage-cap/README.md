# Mockup: storage usage and the refusal (#573)

- Date: 2026-12-08 (Sprint 13, epic #580). For ADR 0027 point 8: where a studio sees how much of its 20 GB it uses.
- Status: **approved** (RG, 2026-12-08): A, a Storage card on Profile and a note on Projects from 90% used.
- Frames in `frames/`: desktop (1280) dark and light, phone (iPhone 13) dark. The same set is in the project Library,
  `573-storage-cap/`. Numbers in the usage frames are made up (12.4, 18.6 and 20 GB of 20 GB).
- Scripts: `scripts/seed.spec.ts` (two projects, and the real refusal shot with the limit lowered for a moment, then
  put back), `scripts/mock.mjs` (the real pages with injected markup in the design tokens). Absolute paths from the
  cloud session that made them (`/tmp/s573/`). Copy is a proposal, in our own words.

## Decision for RG

| Question | Options | Recommendation |
| --- | --- | --- |
| Where does the studio see its usage? | **A** a Storage card on Profile, and a warning on Projects only once 90% is used; **B** a usage line and meter under the Projects heading, always | **A** |

Why A: usage is something to check now and then, not on every visit, and 20 GB is a lot for most studios today. The
warning on Projects comes early enough (about 2 GB left, roughly 20 WAV mixes) to clean up before an upload is
refused, and it's the place a paid plan's "get more room" offer can go later (#143). B keeps the number in view every
day, which reads as a quota nag while there's no plan to upgrade to.

## Frames

| Frame | What it shows |
| --- | --- |
| `A1-profile-storage` | Storage card on Profile under Studio name: used, of 20 GB, left (mono), a thin amber meter, what counts. |
| `A2-profile-almost-full` | At 90% or more: an amber "Almost full" tag. |
| `A3-profile-full-freeing` | Full: a red "Full" tag. Deletes the worker hasn't cleared yet are named ("still being cleared, frees up in a few minutes"), so a studio that just deleted doesn't think it failed. |
| `A4-projects-almost-full` | At 90% or more, one amber note under the Projects heading, linking to the Storage card. Gone below 90%. |
| `B1-projects-always` | Option B: the usage line and meter under the Projects heading, always. |
| `refusal-desktop`, `refusal-phone` | Built, not a mockup: the refusal where upload errors already show (both options), here with the limit lowered for the shot. |

Rules both options keep: only the studio's members see usage (clients never); the numbers come from
`workspace_storage`, the same sum the refusal uses; the meter is amber (the design system's one accent); only the "Full" tag is red.
