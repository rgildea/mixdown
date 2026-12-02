/** The download arrow: the player's Download button (#92). The upload arrow (UploadIcon) turned over. */
export function DownloadIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 3v9M4 8l4 4 4-4M3 14h10" />
    </svg>
  );
}
