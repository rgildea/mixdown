// The Projects page's size glyph (#199): one bar per track, like the wordmark's meter, capped so a long album
// stays the width of ten. Decorative: the row says the count in words.
const HEIGHTS = [7, 13, 10, 5, 12, 8, 14, 6, 11, 9];

export function TrackMeter({ count }: { count: number }) {
  const bars = Math.min(Math.max(count, 0), HEIGHTS.length);
  return (
    <span aria-hidden="true" className="inline-flex h-3.5 w-9 shrink-0 items-end gap-0.5">
      {bars === 0 ? (
        <i className="block h-[3px] w-[3px] rounded-[1px] bg-line-active" />
      ) : (
        HEIGHTS.slice(0, bars).map((h, i) => <i key={i} className="block w-[3px] rounded-[1px] bg-line-active" style={{ height: h }} />)
      )}
    </span>
  );
}
