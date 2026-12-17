import "client-only";
import { cx } from "@/components/ui";
import { formatGainDb, formatLevel, type Match } from "@/lib/loudness-rules";

type Row = {
  id: string;
  version_number: number;
  name: string;
  integrated_lufs?: number | null;
  sample_peak_dbfs?: number | null;
  true_peak_dbtp?: number | null;
};

/**
 * What loudness matching does on this track (#310, mockup 310-a): the target and what set it, then each version's
 * LUFS-I, true peak (#190; the sample peak with an asterisk on a version uploaded before it) and gain with its reason, newest first, the one playing in amber. Everything it says comes from
 * `matchGains`, so the words can't drift from the gains the player applies. Clients see it too, numbers included.
 *
 * Shown inside the readout's Popover; past 6 versions the table scrolls inside the panel.
 */
export function LoudnessMatchPanel({
  match,
  versions,
  playingId,
  off,
}: {
  match: Match;
  versions: readonly Row[];
  /** The version heard now (amber). */
  playingId: string;
  /** Matching is off, or the browser hasn't let the gain apply yet: every version plays as uploaded. */
  off: boolean;
}) {
  const rows = versions.toSorted((a, b) => b.version_number - a.version_number);
  return (
    <div className="flex flex-col gap-2.5 px-3.5 pt-3 pb-3.5" data-testid="match-panel">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-medium text-foreground">Loudness match</p>
          <p className="font-mono text-xs font-medium text-accent-text" data-testid="match-target">
            Target {formatLevel(match.target)} LUFS
          </p>
        </div>
        <p className="mt-1 text-xs text-subtle" data-testid="match-target-note">
          {match.targetNote}
        </p>
      </div>
      {off && <p className="text-xs font-medium text-foreground">Off: every version plays as uploaded.</p>}
      {/* About 6 versions (two lines each) before it scrolls. Focusable, so the keyboard can scroll it in Safari too. */}
      <div
        className="max-h-80 overflow-y-auto rounded-control"
        tabIndex={0}
        role="region"
        aria-label="Versions"
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr className="font-mono text-[11px] tracking-[0.06em] text-subtle">
              <th scope="col" className="w-0 border-b border-line pr-3.5 pb-1 font-normal">
                <span className="sr-only">Version</span>
              </th>
              <th scope="col" className="border-b border-line pb-1 font-normal">
                VERSION
              </th>
              <th scope="col" className="border-b border-line pb-1 pl-3.5 text-right font-normal">
                <abbr title="Integrated loudness, LUFS (BS.1770-4)" className="no-underline">
                  LUFS-I
                </abbr>
              </th>
              <th scope="col" className="border-b border-line pb-1 pl-3.5 text-right font-normal">
                <abbr title="True peak, dBTP (BS.1770-4)" className="no-underline">
                  TRUE PEAK
                </abbr>
              </th>
              <th scope="col" className="border-b border-line pb-1 pl-3.5 text-right font-normal">
                GAIN
              </th>
            </tr>
          </thead>
          {rows.map((v) => {
            const m = match.versions[v.id];
            if (!m) return null;
            const now = v.id === playingId;
            return (
              // One body per version: its numbers, then its reason.
              <tbody key={v.id} data-testid="match-row" data-version={v.version_number} aria-current={now || undefined}>
                <tr className="align-baseline">
                  <th scope="row" className={cx("pt-2 pr-3.5 font-mono text-xs font-medium", now ? "text-accent-text" : "text-foreground")}>
                    v{v.version_number}
                  </th>
                  <td className="max-w-0 truncate pt-2 text-foreground">{v.name}</td>
                  <td className="pt-2 pl-3.5 text-right font-mono text-xs text-muted">
                    {typeof v.integrated_lufs === "number" ? formatLevel(v.integrated_lufs) : "–"}
                  </td>
                  <td className="pt-2 pl-3.5 text-right font-mono text-xs text-muted">
                    {typeof v.true_peak_dbtp === "number"
                      ? formatLevel(v.true_peak_dbtp)
                      : typeof v.sample_peak_dbfs === "number"
                        ? `${formatLevel(v.sample_peak_dbfs)}*`
                        : "–"}
                  </td>
                  <td
                    className={cx("pt-2 pl-3.5 text-right font-mono text-xs font-medium whitespace-nowrap", now ? "text-accent-text" : "text-foreground")}
                  >
                    {formatGainDb(m.gain)}
                  </td>
                </tr>
                <tr>
                  <td />
                  <td colSpan={4} className="pt-0.5 text-xs text-subtle" data-testid="match-reason">
                    {m.reason}
                  </td>
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <p className="border-t border-line pt-2 text-xs text-subtle">
        The loudest version stays as uploaded unless a quieter one can&apos;t be raised to meet it. Boosts keep 1 dB of
        room under 0 dBTP (true peak, BS.1770-4) and stop at +12 dB.
      </p>
      {match.standIn.length > 0 && <p className="-mt-1.5 text-xs text-subtle" data-testid="match-stand-in">{standInNote(match.standIn)}</p>}
    </div>
  );
}

/** "* v1 was uploaded before true peak was measured: its sample peak (dBFS) stands in." (#190, ADR 0010 option A) */
function standInNote(ns: readonly number[]): string {
  const names = ns.map((n) => `v${n}`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return names.length === 1
    ? `* ${list} was uploaded before true peak was measured: its sample peak (dBFS) stands in.`
    : `* ${list} were uploaded before true peak was measured: their sample peaks (dBFS) stand in.`;
}
