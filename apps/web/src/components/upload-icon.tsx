/** The upload arrow: a track's "Upload vN" button (#246) and the drop targets (#328). */
export function UploadIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 12V3M4 7l4-4 4 4M3 14h10" />
    </svg>
  );
}
