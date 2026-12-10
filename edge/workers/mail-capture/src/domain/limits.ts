// The capture store's bounds (INFRA-0007, D-280). Code constants of a
// staging test fixture, like Cadence's limits.ts, not product limits: a
// Sign-in email is a few kilobytes with one link, and its link dies within
// minutes, so keeping more or longer only widens what the store holds.

/** Mail larger than this is refused before its body is read. */
export const MAX_MAIL_BYTES = 128 * 1024;
/** At most this many distinct staging links are kept from one message. */
export const MAX_LINKS = 4;
/** A link longer than this is not kept. */
export const MAX_LINK_CHARS = 2048;
/** The store refuses new mail once it holds this many messages. */
export const MAX_STORED = 32;
/** A stored message is deleted this long after it arrived, read or not. */
export const RETENTION_MS = 10 * 60 * 1000;
/** Header fields beyond this many make the message unreadable to us. */
export const MAX_HEADER_FIELDS = 200;
/** A take request's body larger than this is refused unread. */
export const MAX_TAKE_BODY_BYTES = 256;
/** How far ahead of the Worker's clock a reader's `since` may be (clock skew). */
export const MAX_CLOCK_SKEW_MS = 60 * 1000;
/** The team's certs are fetched again for an unknown key at most this often. */
export const CERTS_REFETCH_MS = 60 * 1000;
