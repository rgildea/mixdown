// Automatic retry of a failed upload PUT (#21, ADR 0003 step 3): which failures retry, and how long each retry waits.
// Pure, so every edge case has a unit test; used by the browser's uploader (components/version-upload.tsx).

/**
 * The waits before each automatic retry: twice, then the row offers "Try again". Short, as a dropped connection that
 * comes back usually does so within seconds.
 */
export const RETRY_DELAYS_MS = [1_000, 3_000] as const;

/**
 * What a PUT's HTTP status (0: no response, a network error) means for the upload. `retry`: trying again might work
 * (a network error or a 5xx). `stored`: a re-signed PUT (`ifNoneMatch`) found an object at its key, so it arrived on an
 * earlier try whose response was lost (412). `refused`: storage turned it down (a bad signature, an expired URL, bytes
 * that don't match the signed SHA-256), and sending the same request again can't help. On R2 a signature-error 403
 * (a bad signature, an expired URL) carries no CORS header, so the browser sees status 0 and it is retried after all
 * (ADR 0003 step 3); an expired URL gets a fresh one that way.
 */
export function putFailure(status: number, ifNoneMatch: boolean): "retry" | "stored" | "refused" {
  if (status === 0 || status >= 500) return "retry";
  if (status === 412 && ifNoneMatch) return "stored";
  return "refused";
}

/** The wait before automatic retry `attempt` (1, 2), or null once both are spent. */
export function retryDelay(attempt: number): number | null {
  return Number.isInteger(attempt) && attempt >= 1 && attempt <= RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempt - 1] : null;
}
