# W3 kickoff (2026-11-22, #10)
- **Asked (Ryan):** run the Week 3 kickoff; write a story for loudness-normalized playback, and discuss whether it needs
  a spike first.
- **Decided (Ryan):** goal as in `PROJECT.md`. No loudness spike: the design went straight into an ADR 0010 amendment
  (measure per-slice loudness, integrated LUFS and sample peak at upload; matched playback through Web Audio, −1 dB
  ceiling, +12 dB cap built into the target, `crossorigin` on every song, only for songs with 2+ measured versions, toggle on by default) plus an ADR 0003 note
  (`crossorigin` audio; bucket CORS unchanged because production is on `*.vercel.app`), PR #112. A new upload becomes
  current. Studio members and a comment's own author can resolve it. Stretch stories stay in the week.
- **Done:** new stories #113 (upload v2), #114 (measure loudness), #115 (resolve), #116 (client-comment email, needs an
  ADR); #91 rewritten and pulled in; Out of scope / Done when added to #71, #87, #90, #65, #79; CORS step on #16;
  #10 has the goal and the ordered checklist. Ryan adds `ready`.
- **AI got wrong:** first said bad CORS would make Web Audio play silence. With `crossorigin` set, it makes the audio
  fail to load; silence only happens when the attribute is missing. Also overstated the CORS change: production
  already matches `*.vercel.app`.
- **Found:** the epic had no story for uploading a second version (`finishUpload` hardcodes `version_number: 1`).
