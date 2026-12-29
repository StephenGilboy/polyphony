// Cadence's protocol bounds (CAD-0002, Q-4): constants of the protocol, like
// Counterpoint's manifest bound and a Motif's 64 KiB of arguments, not
// operational limits (D-06). Per-Grant rate limits are CAD-0004's config.

/** The largest request body Cadence reads, in bytes: refused with 413 above it, before parsing. */
export const MAX_REQUEST_BYTES = 256 * 1024;

/** How long Cadence waits for a Motif's answer to a Tool call. */
export const MOTIF_TIMEOUT_MS = 10_000;

/** How long Cadence waits for Fermata's answer about a token; past it the request is 503, never a pass (D-291). */
export const AUTHORITY_TIMEOUT_MS = 5_000;

/**
 * How long one request waits for the registry's snapshot when a read is due
 * (CAD-0007): each waiter on its own clock, so none hangs on a read another
 * request started. Past it the request goes on with the copy it has.
 */
export const REGISTRY_READ_TIMEOUT_MS = 2_000;

/**
 * The most different reads one page read makes (CAD-0011): a page's Panels
 * past it are failed without a call, so one Page can't fan out without
 * bound. Eight answers also bound what one isolate holds at once.
 */
export const MAX_PAGE_READS = 8;

/** The most Copy keys one page read takes: as many as a Page may have Blocks (Counterpoint's MAX_PAGE_BLOCKS). */
export const MAX_FRESH_KEYS = 200;

/** The longest Copy key it takes, in characters; Counterpoint's are 78. */
export const MAX_FRESH_KEY_CHARS = 128;

/**
 * The most bytes of accepted answers one page read returns, as JSON in UTF-8
 * (CAD-0011): over the largest any one Panel kind may have, and far enough
 * under the 32 MiB one RPC may carry to leave room for the plan. An answer
 * that doesn't fit is failed, so a big page loses Panels, not itself.
 */
export const MAX_PAGE_ANSWER_BYTES = 24 * 1024 * 1024;

/** How long a client may cache a tools/list answer (2026-07-28 `ttlMs`); always `private`, since the list depends on the token. */
export const TOOLS_LIST_TTL_MS = 60_000;

/** The most bytes of arguments one Owner page call takes, as JSON in UTF-8 (CAD-0014): as many as a Motif reads. */
export const MAX_OWNER_PAGE_ARGS_BYTES = 64 * 1024;

/** The most bytes of a Motif's answer an Owner page call passes on, in UTF-8 (CAD-0014): a list and its texts, with room. */
export const MAX_OWNER_PAGE_ANSWER_BYTES = 2 * 1024 * 1024;

/**
 * The least time a page's deadline must still leave when a Confirmation is
 * used (CAD-0014): Lockdown, the registry and the Motif come after it, and a
 * code spent with no time left for them is a code the Owner types again.
 */
export const MIN_CARRY_OUT_MS = 2_000;
