// PAGES (OVT-0010, D-384): the times a composed page is built under, as
// deploy config. Pure. One JSON value with exactly these members, all
// positive whole numbers. Left out, the home page needs no Motif and asks
// for none; malformed is the same, and the shell logs it, because a typo in
// a time must not take the home page down.

/** The longest refresh deadline: `waitUntil` ends 30 seconds after the response, and the Copy must still be written. */
export const MAX_REFRESH_DEADLINE_MS = 25_000;

export interface PagesConfig {
  /** How long a page waits before it goes out with what it has. */
  readonly pageDeadlineMs: number;
  /** When every read is over, counted from the request's arrival: before the page's own end, so an answer with the fast Panels in it is back in time. */
  readonly readDeadlineMs: number;
  /** The longest Cadence is given for the Page itself (OVT-0011): at most half of the reads' time, so its Panels have the rest. */
  readonly sourceDeadlineMs: number;
  /** How long a refresh after the response may take: longer than a page's read, so a slow Motif can still fill a Copy. */
  readonly refreshDeadlineMs: number;
  readonly copyFreshSecs: number;
  readonly copyStaleSecs: number;
  /** How long a key rests after a failed read, and what Retry-After says. */
  readonly retrySecs: number;
}

export type PagesResult = { readonly kind: "absent" } | { readonly kind: "malformed" } | { readonly kind: "ok"; readonly pages: PagesConfig };

const MEMBERS = ["copy_fresh_secs", "copy_stale_secs", "page_deadline_ms", "read_deadline_ms", "refresh_deadline_ms", "retry_secs", "source_deadline_ms"] as const;

export function parsePages(v: unknown): PagesResult {
  if (v === undefined || v === "") return { kind: "absent" };
  const m = numbers(v);
  if (m === null || m.read_deadline_ms >= m.page_deadline_ms || 2 * m.source_deadline_ms > m.read_deadline_ms || m.copy_stale_secs <= m.copy_fresh_secs || m.refresh_deadline_ms <= m.read_deadline_ms || m.refresh_deadline_ms > MAX_REFRESH_DEADLINE_MS) return { kind: "malformed" };
  return {
    kind: "ok",
    pages: {
      pageDeadlineMs: m.page_deadline_ms,
      readDeadlineMs: m.read_deadline_ms,
      sourceDeadlineMs: m.source_deadline_ms,
      refreshDeadlineMs: m.refresh_deadline_ms,
      copyFreshSecs: m.copy_fresh_secs,
      copyStaleSecs: m.copy_stale_secs,
      retrySecs: m.retry_secs,
    },
  };
}

function numbers(v: unknown): Record<(typeof MEMBERS)[number], number> | null {
  if (typeof v !== "string") return null;
  let o: unknown;
  try {
    o = JSON.parse(v);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
  const keys = Object.keys(o).sort();
  if (keys.length !== MEMBERS.length || !MEMBERS.every((k, i) => k === keys[i])) return null;
  if (!Object.values(o).every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  return o as Record<(typeof MEMBERS)[number], number>;
}
