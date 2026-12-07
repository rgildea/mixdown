// The words of the stats help page (#492, mockup B approved by RG 2026-12-07): one entry per row of the Stats panel
// (#190, #505), the live meter's readouts (#191) and the states with no figure. Each entry's id is the panel row's key,
// so the panel links a row with `statsHelpHref(row.key)`. Pure, no React: the page renders it, unit tests check it.
//
// Text conventions (rendered by app/help/stats/page.tsx): `…` is a figure in mono, [Over 0] is the Over 0 flag.
// What a "how we measure it" row says must match the code: loudness-rules.ts, meter-rules.ts, file-info-rules.ts and
// ADR 0010. Labels match the panel's word for word (the #190 rule: every number names its measure).

export const STATS_HELP_PATH = "/help/stats";

/** The help entry for a Stats panel row (or a live meter readout, or a state), by its key. */
export const statsHelpHref = (key: string) => `${STATS_HELP_PATH}#${key}`;

export type HelpEntry = {
  /** The anchor: the panel row's key. */
  id: string;
  /** The label exactly as the panel shows it. */
  label: string;
  /** The faint text after the label in the panel (LUFS-I, average…), if any. */
  measure?: string;
  /** The unit the value is shown in, if any. */
  unit?: string;
  /** Shown as the Over 0 flag instead of plain text. */
  flag?: boolean;
  /** One plain sentence. */
  gist: string;
  rows: [heading: string, text: string][];
};

export type HelpGroup = { id: string; title: string; lede?: string; entries: HelpEntry[] };

export const STATS_HELP: HelpGroup[] = [
  {
    id: "file",
    title: "File",
    lede: "Read from the file’s header when it was uploaded, not measured.",
    entries: [
      {
        id: "format",
        label: "Format",
        gist: "The kind of file: WAV, AIFF, FLAC, MP3, AAC or M4A.",
        rows: [
          [
            "What it is",
            "Decided by the file’s extension. WAV, AIFF and FLAC are lossless; MP3, AAC and M4A are lossy (some detail was thrown away to make the file smaller).",
          ],
          ["What it doesn’t tell you", "Whether a lossless file was made from a lossy one. A WAV exported from an MP3 still sounds like the MP3."],
        ],
      },
      {
        id: "sample-rate",
        label: "Sample rate",
        gist: "How many samples a second the file holds, per channel.",
        rows: [
          ["Typical", "`44.1 kHz` (CD and most streaming) or `48 kHz` (video); `88.2`, `96 kHz` and up for high-resolution masters."],
          ["What it doesn’t tell you", "Whether the music was recorded or mixed at that rate."],
        ],
      },
      {
        id: "bit-depth",
        label: "Bit depth",
        gist: "How finely each sample is stored, in a lossless file.",
        rows: [
          [
            "Typical",
            "`16-bit` (CD), `24-bit` (most masters and mixes), `32-bit float` (a mix bounced straight from a DAW; it can hold levels above 0 dBFS).",
          ],
          ["What it doesn’t tell you", "Whether those bits hold real detail: a 16-bit file padded to 24 bits shows 24."],
        ],
      },
      {
        id: "bit-rate",
        label: "Bit rate",
        measure: "average",
        gist: "How much data a second a lossy file uses (MP3, AAC, M4A).",
        rows: [
          ["How we get it", "The audio’s size (the file without its tags) divided by its length, so it’s an average over the whole file."],
          ["Typical", "`128–320 kbps`. Higher usually means closer to the original."],
        ],
      },
      { id: "channels", label: "Channels", gist: "Mono, stereo, or more.", rows: [] },
    ],
  },
  {
    id: "loudness",
    title: "Loudness",
    lede: "How loud the version sounds. Loudness is measured in LUFS, through a filter that hears roughly like an ear (less deep bass, a little more upper mids). Closer to 0 is louder.",
    entries: [
      {
        id: "integrated",
        label: "Integrated",
        measure: "LUFS-I",
        unit: "LUFS",
        gist: "How loud the whole version sounds, start to end.",
        rows: [
          [
            "How we measure it",
            "ITU-R BS.1770-4: the audio, filtered as above, in 400 ms blocks. Blocks quieter than −70 LUFS are left out, then any block more than 10 LU below the average of the rest, so quiet intros and gaps don’t drag the figure down.",
          ],
          [
            "Typical",
            "Loud pop, rock and electronic masters often sit around `−10` to `−7 LUFS`; acoustic, jazz and classical lower. An unmastered mix is usually much quieter, and that’s fine. Most streaming services turn a louder master down to about `−14 LUFS` (Apple Music about `−16`), so extra loudness doesn’t play louder there.",
          ],
          ["What it doesn’t tell you", "How loud the loudest part is, or whether it sounds good. Two masters at the same LUFS-I can feel very different."],
        ],
      },
      {
        id: "short-term-max",
        label: "Short-term max",
        measure: "LUFS-S",
        unit: "LUFS",
        gist: "How loud the loudest 3 seconds are.",
        rows: [
          ["How we measure it", "The loudness of every 3-second stretch, stepped every 100 ms (EBU Tech 3341), with nothing left out; we show the highest."],
          ["Typical", "A few LU above Integrated for a steady master; more for a song that builds from quiet to loud."],
          ["What it doesn’t tell you", "How long the loud part lasts."],
        ],
      },
      {
        id: "loudness-range",
        label: "Loudness range",
        measure: "LRA",
        unit: "LU",
        gist: "How far the loudness moves between the quieter and louder sections.",
        rows: [
          [
            "How we measure it",
            "EBU Tech 3342, on the same 3-second stretches: quieter than −70 LUFS or more than 20 LU below the average is left out, then the spread from the quietest 10 % to the loudest 5 %.",
          ],
          ["Typical", "`3–8 LU` for most pop, rock and electronic; `10 LU` or more for film scores and classical."],
          ["What it doesn’t tell you", "How punchy single hits are: that’s PLR, PSR and DR. One very loud moment barely moves it."],
        ],
      },
    ],
  },
  {
    id: "peaks",
    title: "Peaks",
    lede: "How close the audio gets to the top of the scale. 0 is the most a file can hold at full scale; above it the audio clips.",
    entries: [
      {
        id: "true-peak",
        label: "True peak",
        unit: "dBTP",
        gist: "The highest point the sound wave reaches, including between the stored samples.",
        rows: [
          [
            "How we measure it",
            "ITU-R BS.1770-4, Annex 2: each channel is upsampled 4× (files below 176.4 kHz) and the highest value is taken. It’s never shown below the sample peak.",
          ],
          [
            "Typical",
            "Masters are usually kept at or below `−1.0 dBTP`, because turning a file into MP3 or AAC for streaming can push its peaks up. Mixdown’s loudness match uses −1 dBTP as its ceiling too. Above `0.0 dBTP` the panel shows [Over 0].",
          ],
          ["What it doesn’t tell you", "Whether a given player will distort: it’s a close estimate of the peak a converter rebuilds, not a recording of it."],
        ],
      },
      {
        id: "sample-peak",
        label: "Sample peak",
        unit: "dBFS",
        gist: "The largest value stored in the file.",
        rows: [
          ["How we measure it", "The largest sample in any channel, as stored, with no upsampling."],
          ["Typical", "Slightly below the true peak."],
          [
            "What it doesn’t tell you",
            "Overs between samples. A file whose sample peak is `−0.1 dBFS` can still have a true peak above 0. Sample peak and true peak are different measures: use true peak for a ceiling.",
          ],
        ],
      },
      {
        id: "over-0",
        label: "Over 0",
        flag: true,
        gist: "Shown beside a peak above 0.0: a true peak above 0.0 dBTP, or a sample peak above 0.0 dBFS (only a 32-bit float file can store that).",
        rows: [
          [
            "What it means",
            "The audio will clip when it’s played at full level or converted to a fixed-point or lossy file. It’s worth asking the engineer about. Being above −1 dBTP but below 0 isn’t flagged.",
          ],
        ],
      },
    ],
  },
  {
    id: "dynamics",
    title: "Dynamics",
    lede: "How much the peaks rise above the loudness: a rough measure of how much the master has been squashed.",
    entries: [
      {
        id: "plr",
        label: "Peak to loudness",
        measure: "PLR",
        unit: "dB",
        gist: "How far the true peak sits above the whole version’s loudness.",
        rows: [
          ["How we work it out", "True peak minus Integrated, worked out when you look from the two figures above."],
          ["Typical", "Around `7–10 dB` for a heavily limited master; `12 dB` and more for an open, dynamic one."],
          ["What it doesn’t tell you", "It rests on one peak, so a single stray transient raises it."],
        ],
      },
      {
        id: "psr",
        label: "Peak to short-term",
        measure: "PSR",
        unit: "dB",
        gist: "How far the true peak sits above the loudest 3 seconds.",
        rows: [
          ["How we work it out", "True peak minus Short-term max."],
          ["Typical", "Below about `6 dB`, the loudest section is heavily limited."],
          ["What it doesn’t tell you", "Where that loudest stretch is: it may not be the one with the highest peak."],
        ],
      },
      {
        id: "dr",
        label: "Dynamic range",
        measure: "DR",
        gist: "The figure the popular DR meters show, written DR8.",
        rows: [
          [
            "How we measure it",
            "The “TT DR” method: each channel in 3-second blocks, unfiltered; the gap in dB between the second-highest block peak and the average level of the loudest 20 % of blocks; the channels averaged and rounded to a whole number.",
          ],
          [
            "Typical",
            "`DR4`–`DR7` for dense, loud masters; `DR8`–`DR12` for more open ones; `DR14` and up is very dynamic. Heavily clipped audio can read below 0.",
          ],
          ["What it doesn’t tell you", "Not the same as LRA (which follows sections) or PLR (which uses true peak and LUFS)."],
        ],
      },
    ],
  },
  {
    id: "live-meter",
    title: "Live meter",
    lede: "The bars and readouts beside the waveform, moving while the version plays. They meter the file as uploaded, before any loudness match, so their peak agrees with the Stats panel and not with what you hear when match is on.",
    entries: [
      {
        id: "meter-peak",
        label: "Peak",
        unit: "dBTP",
        gist: "The highest true peak of the last 1.5 seconds. The bars show each channel’s true peak and turn red above 0.0 dBTP.",
        rows: [],
      },
      { id: "meter-short-term", label: "Short-term", unit: "LUFS", gist: "The loudness of the last 3 seconds, the same measure as Short-term max.", rows: [] },
      { id: "meter-momentary", label: "Momentary", unit: "LUFS", gist: "The loudness of the last 400 ms: it follows single words and hits.", rows: [] },
    ],
  },
  {
    id: "no-figure",
    title: "When there’s no figure",
    entries: [
      {
        id: "too-short",
        label: "Too short",
        gist: "The version is shorter than the measure needs: 0.4 s for Integrated and PLR, 3 s for Short-term max, LRA and PSR, 6 s for DR.",
        rows: [],
      },
      { id: "silent", label: "Silent", gist: "The file holds digital silence, or nothing loud enough to measure.", rows: [] },
      {
        id: "not-measured",
        label: "Not measured",
        gist: "The version was uploaded before Mixdown measured that figure, or its header doesn’t say. Uploading the file again as a new version measures everything.",
        rows: [],
      },
      {
        id: "loudness-not-measured",
        label: "Loudness not measured",
        gist: "The browser that uploaded the file couldn’t decode it, so there are no loudness figures. File details may still show.",
        rows: [],
      },
    ],
  },
];

/** Every entry's anchor, in page order. */
export const STATS_HELP_IDS = STATS_HELP.flatMap((g) => g.entries.map((e) => e.id));

/** A piece of help text: plain, a figure (mono), or the Over 0 flag. */
export type HelpTextPart = { kind: "text" | "figure" | "flag"; text: string };

/** Splits help text on its conventions: `…` is a figure, [Over 0] is the flag. */
export function helpTextParts(text: string): HelpTextPart[] {
  const parts: HelpTextPart[] = [];
  for (const m of text.split(/(`[^`]+`|\[Over 0\])/)) {
    if (!m) continue;
    if (m.startsWith("`") && m.endsWith("`") && m.length > 1) parts.push({ kind: "figure", text: m.slice(1, -1) });
    else if (m === "[Over 0]") parts.push({ kind: "flag", text: "Over 0" });
    else parts.push({ kind: "text", text: m });
  }
  return parts;
}
