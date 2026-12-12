# Spike #141: reference tracks (A/B a mix against a reference)

- Date: 2026-12-12 (Sprint 14, epic #605)
- Question: how should a project carry **reference tracks** that the studio and the client can A/B against a mix, and
  what is worth building before the private beta (#145)?
- Result: **the two options in #141 are two different features, and only the second one needs new data.** Option 1
  (a rough mix, or the final mix against the master) is the same song, so it is a version, and the version picker
  already switches between versions at the same spot, loudness-matched. What it lacks is a one-press A/B. Option 2
  (other songs: "make it sound like this") is the gap the feature comparison found, and it needs its own table.
  Recommendation **B**: an A/B button first (no migration), then references as their own table, per project.
  [ADR 0030](../adr/0030-reference-tracks.md).
- **Decided** (RG, 2026-12-12): **B, per project (album)**. Per track was weighed: the build differs by one column and
  a filter, but an album-wide reference would have to be uploaded once per track (and counted once per track against
  the 20 GB), and adding a nullable `track_id` later is cheap while going back is not. ADR 0030 Accepted.
  Mockups: [docs/specs/141-reference-tracks](../specs/141-reference-tracks/README.md).

## What already works (option 1)

Today, on any track with two versions, the studio and the client can:

- pick another version in the picker and hear it **at the same spot**, with no gap (seamless switching, #159);
- hear it **loudness-matched** (on by default, #91, #310), or at its real level with the Match loudness switch off;
- read each version's LUFS-I, true peak and the gain applied in the loudness panel (#190).

So "upload the rough mix as v1 and compare v4 against it" works now, and so does the mastering case: the mix as
received is v1, the masters are v2 onwards, matched by default so the louder master doesn't win just by being louder.

What's missing for option 1:

1. **A one-press A/B.** Comparing means opening the picker and choosing, twice per round. Every reference tool has a
   single A/B control; it's the core gesture.
2. **A rough mix added late becomes current.** A version uploaded after v1 to v3 becomes v4 and current, gets a
   version email and a client preview. The studio can Make current back, but the client may already have had the
   email. This is a real but small annoyance; the Upload ask that delivery renders already have (#585) could later
   offer "a reference mix, not for review" too. Not proposed now.

Push-back on option 1 as written in #141 ("one reference version per song", a flag on a version): marking a version
as "the reference" adds a concept but no capability that an A/B button doesn't give. The button needs no data: it
flips between the version you're hearing and the one you heard before it.

## Option 2: other songs

A commercial track the client loves, or the band's last record. It differs from a version in every way that matters:

| | A version | A reference (other song) |
|---|---|---|
| Same song? | Yes, so the same spot means something | No, so each keeps its own playhead |
| Numbered, current, approved, delivered, emailed | Yes | Never |
| Comments | Yes | No: comments are about our mix ("chorus darker than the ref" goes on the version) |
| Belongs to | A track | The project (an album often has one sound to aim for) |
| Whose audio | The studio's work | Usually someone else's, often commercial |
| Loudness | Matched to the other versions | Matched the same way (a master is ~10 dB louder than a mix; unmatched, it always "sounds better") |

## Where a reference lives: three ways

| Option | What it is | For | Against |
|---|---|---|---|
| **A** A flag on `versions` (`kind = 'reference'`) | A reference is a version of a track that is never numbered, current, approved, delivered or emailed | Reuses the whole upload path, the deck, waveform, loudness, stats and storage rules for free | Every rule about versions needs an "except references" (I counted 12: numbering, make current, version emails, preview jobs, `version_audio` and Download, `release_delivery`, delivery renders, reviews and the approval record, comments, reorder, the last-version rule, the picker). Miss one and a commercial track is emailed, delivered or approved. Only fits per track. |
| **B** Its own table, `reference_tracks`, per project (recommended) | Like extra delivery files (#358): its own rows, upload path and playback route; the player lists them under the versions | None of the version rules can touch a reference, by construction: safe by default. Fits an album's one sound. Mirrors a path we already built (`delivery-file-upload.ts`, `add_delivery_file`) | More code than A: a migration with RLS, grants and storage triggers, a finish function, a playback route. About two build stories |
| **C** No references (A/B button only) | Ship option 1's button and stop | Smallest; no migration | Leaves the gap the feature comparison found: clients set expectations with reference songs (ClearMix and Opusonix offer it) |

A "reference track" as a kind of **track** was also looked at and dropped: tracks carry per-track verdicts, numbering
on the project page, version emails and `release_delivery`'s "every track" rule, so it needs as many exceptions as A.

## Recommendation B, in detail

### The A/B button (story 1, no migration)

- One **A/B** button beside the version picker flips between what's playing and what you heard just before it (a
  version or, once story 2 lands, a reference). Like a TV remote's "last channel": no setup, no saved pairs. The
  picker still chooses what B is: pick v1, pick v4, then A/B flips v4 and v1. Before any switch it goes to the version
  below the current one; hidden when there's nothing to flip to. A key does the same (`B`, outside text fields).
- Versions flip at the same spot, as the picker does today. Nothing is stored; it's per page visit.
- Studio and client both get it.

### References (story 2, migration)

- **Per project**, not per track. On every track of the project the picker shows a **References** group under the
  versions. One table row per file; no versions of a reference. At most **5 per project**: enough for an album's aims,
  and it keeps the menu short (a cap is easy to raise, hard to lower).
- **Added by the studio only**, from the picker's "Add reference…" (beside "Manage versions…"); removed in Manage
  versions. No rename (the tags or file name are the name).
  Client uploads wait for the upload link (#431): an anonymous guest writing to storage needs its own abuse and
  storage-cap rules.
- **Same upload rules** as a version (WAV, AIFF with its FLAC copy, FLAC, MP3, AAC, M4A), scanned in the browser the
  same way (peaks, loudness, true peak, SHA-256), so it gets a waveform and stats. The name comes from the file's tags
  (artist and title), else the file name.
- **Its own playhead**: switching to a reference resumes it where you left it (it's another song, so the same second
  means nothing). Its waveform shows; the comment box says references take no comments.
- **Loudness**: references follow the versions and never move them. The versions are matched as today (#310); each
  reference is then brought to their level: a commercial reference is simply lowered, a quiet one is raised only as
  far as its headroom allows (the panel says so). One the browser couldn't measure plays at its real level, labelled,
  and matching stays on for the versions; when the versions themselves can't be matched, references play at real
  level too. (Counting references as versions, as first drafted, would let one
  unmeasured or quiet reference turn matching off or lower every version on the album.) The Match loudness switch off plays everything at real level, which is the "how loud is it really" compare;
  the panel lists the reference's LUFS-I and true peak beside the versions'.
- **Who sees them**: everyone with access to the project, including the client on the review link (the point is that
  both sides hear the same target). No Download button or attachment URL for anyone (the studio has the file), never
  in a delivery, a Download all zip, an email, the approval record or a review. Playback streams the original on a
  short-lived URL, so anyone who can play it could save it, as with versions on a Listen
  only or Open project; on a Preview project the client gets the reference's original though versions are
  preview-only.
- **Streams the original** to the client, also on a Preview project: the preview-until-release rule (ADR 0025) protects
  the studio's unreleased work, and a reference isn't that. No preview job.
- **Storage**: counts against the studio's 20 GB like any file (ADR 0027); deleted with the project.

### Rights (commercial references)

Not legal advice. Storing a copy of a commercial song and streaming it to one client is what studios do today by
email and file transfer, but Mixdown would be the host. Before the public beta (#146), the Terms should say the studio
must have the right to use what it uploads and that references are for private comparison, and Mixdown needs a
takedown process (US DMCA safe harbour needs a registered agent, a takedown process and a repeat-infringer policy).
The build keeps exposure low but not nil: references are never public, never offered for download, never sent
anywhere, and live only as long as the project; anyone who can play one could still save the stream. For the private beta (invite-only, a handful of studios) that is proportionate; the Terms and
takedown items go on #146.

### Out of scope

- Client uploads (#431). Streaming-service links or imports (as #141 says).
- A per-track reference (an album track that aims somewhere else): a later column if anyone asks.
- Lining up a reference with the mix (same-spot for other songs, loop regions): reference plug-ins do it inside the
  DAW; it isn't what a client needs.
- The "reference mix, not for review" Upload ask for option 1's late rough mix.

## Proposed follow-up stories

1. **A/B between what you heard last** (UI, no migration): the button and key above; studio and client; works with
   versions only until story 2. Mockups: [§1](../specs/141-reference-tracks/README.md#1-the-ab-button-story-1-no-migration).
2. **References on a project** (migration, ADR 0030): table, RLS, grants, storage triggers, pgTAP; studio adds and
   removes up to 5; the picker's References group; own playhead; loudness rule; client sees and plays, never
   downloads. Mockups: [§2, §3](../specs/141-reference-tracks/README.md#2-the-references-group-story-2).
3. Terms line and takedown process: added to #146's checklist, not a story of its own.
