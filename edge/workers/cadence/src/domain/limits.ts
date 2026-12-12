// Cadence's protocol bounds (CAD-0002, Q-4): constants of the protocol, like
// Counterpoint's manifest bound and a Motif's 64 KiB of arguments, not
// operational limits (D-06). Per-Grant rate limits are CAD-0004's config.

/** The largest request body Cadence reads, in bytes: refused with 413 above it, before parsing. */
export const MAX_REQUEST_BYTES = 256 * 1024;

/** How long Cadence waits for a Motif's answer to a Tool call. */
export const MOTIF_TIMEOUT_MS = 10_000;

/** How long Cadence waits for Fermata's answer about a token; past it the request is 503, never a pass (D-291). */
export const AUTHORITY_TIMEOUT_MS = 5_000;

/** How long Cadence waits for a Motif's manifest. */
export const MANIFEST_TIMEOUT_MS = 5_000;

/** How long after a failed manifest fetch Cadence asks again (a failure is never cached for good, D-60). */
export const MANIFEST_RETRY_MS = 30_000;

/** The least time between two fetches of the Access team's certs, when an assertion names a key Cadence hasn't seen. */
export const CERTS_REFETCH_MS = 60_000;

/** How long a client may cache a tools/list answer (2026-07-28 `ttlMs`); always `private`, since the list depends on the token. */
export const TOOLS_LIST_TTL_MS = 60_000;

/** The most characters of a client-sent Tool name that reach the log. */
export const MAX_LOGGED_TOOL_CHARS = 64;

/** The most characters of a Motif's failure detail that reach the log. */
export const MAX_LOGGED_DETAIL_CHARS = 200;
