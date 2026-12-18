/**
 * The "Details" line under a list of files (#700, S16): closed, it's one quiet line; open, each file's full SHA-256,
 * to check a copy is the same bytes. The rows above stay free of hashes; the approval record keeps its own. A native
 * <details>, so it works on a Server Component page with no client code.
 */
export function FileHashes({ files }: { files: readonly { name: string; sha256: string | null }[] }) {
  if (files.length === 0) return null;
  return (
    <details className="group" data-testid="file-hashes">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        Details
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-subtle transition-transform group-open:rotate-90"
        >
          <path d="M6 4l4 4-4 4" />
        </svg>
      </summary>
      <p className="mt-2 text-xs text-subtle">SHA-256 of each file, to check a copy is the same bytes.</p>
      <dl className="mt-2 flex flex-col gap-2">
        {files.map((f, i) => (
          <div key={`${i}-${f.name}`} className="flex flex-col gap-0.5">
            <dt className="truncate font-mono text-xs text-muted" title={f.name}>
              {f.name}
            </dt>
            <dd className="font-mono text-xs break-all text-subtle">{f.sha256 ?? "No hash"}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
