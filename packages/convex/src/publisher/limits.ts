/**
 * How long a publish may take, and how it retries. These keep one that
 * meets a failing R2 or Cloudflare short, and inside both services' limits
 * (the package README, "The publisher").
 */

/**
 * How long a publish run by hand holds the publisher's lease. The lease
 * only keeps two publishes from writing at once: what a request with no
 * answer may still do after its publish is the fence's
 * (`LATE_COMMIT_MS`), not the lease's, so the lease is given up when the
 * publish ends, whatever its requests got. A publish checks
 * `PUBLISH_REQUESTS_UNTIL_MS` before each PUT and before each purge it
 * makes alone (a retry, or one owed), after any pause, and starts neither
 * once that long has passed since it began. One thing may still start
 * past it: the purge `publishFile` makes as soon as R2 has taken a PUT
 * begun before it. A purge's copies are all sent at once, so a purge
 * begun sends every one of them. Each request gives up after 15 seconds,
 * so no request is in flight later than 30 seconds after the limit (a PUT
 * begun just before it, then its purge); by the lease's end, a minute
 * after the limit, the publish has stopped, whether it finished or died.
 */
export const PUBLISH_REQUESTS_UNTIL_MS = 5 * 60_000;
export const PUBLISH_LEASE_MS = PUBLISH_REQUESTS_UNTIL_MS + 60_000;

/**
 * The fence: how long after a write is begun, or after a request of it got
 * no answer or a server error, the bytes are taken as able to commit at R2
 * still, and so kept among those that may be in the bucket even past a
 * later write (`writeEnded`). R2's pages give no limit to how long an
 * abandoned request may take to commit; 10 minutes is the bound the
 * publisher's lease kept before the fence, a starting value.
 */
export const LATE_COMMIT_MS = 10 * 60_000;

/**
 * Requests for one file's write in one publish: the first, and a retry of
 * the same bytes after each `writeUnconfirmed`, which the R2 client's
 * table says is safe.
 */
export const WRITE_TRIES = 3;
/**
 * Between tries of one key: R2 allows one write a second to the same key
 * ("Maximum concurrent writes to the same object name (key): 1 per
 * second", R2's "Limits", last updated 2026-10-30).
 */
export const WRITE_RETRY_SPACING_MS = 1_500;

/**
 * Whether a write's answer leaves its bytes perhaps in the bucket. No
 * answer does (`writeUnconfirmed`), and so does a status of 500 or above,
 * or 408: R2's "Error codes" (last updated 2026-11-10) says of `500
 * InternalError` only "Retry the request" and of `503 ServiceUnavailable`
 * "Retry with exponential backoff", and nothing on R2's pages says that
 * such a write did not complete, nor of a gateway's error or a timeout.
 * Any other status, a 4xx such as `403 AccessDenied`, is a refusal: R2
 * did not take the bytes.
 */
export function mayHaveCommitted(status: number | null): boolean {
  return status === null || status >= 500 || status === 408;
}

/** Purges of one address in one publish, the one `publishFile` makes included. */
export const PURGE_TRIES = 3;
export const PURGE_RETRY_SPACING_MS = 1_000;
