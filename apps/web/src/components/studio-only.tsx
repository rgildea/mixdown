// Marks a field or value only the studio sees (#199): the project's Client. Never rendered on a client's page.
export function StudioOnly() {
  return (
    <span className="ml-1 inline-flex items-center gap-1 align-baseline text-xs font-medium text-subtle">
      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <rect x="3" y="7" width="10" height="7" rx="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
      </svg>
      Studio only
    </span>
  );
}
