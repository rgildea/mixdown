import "client-only";

/** Two arrows chasing each other: Loop on the transport and on a range comment (#548). */
export function LoopIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 7.5V7a2.5 2.5 0 0 1 2.5-2.5h7.5M10.5 2.5l2 2-2 2M13.5 8.5V9a2.5 2.5 0 0 1-2.5 2.5H3.5M5.5 13.5l-2-2 2-2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
