// The pointer history (TON-0003, D-232): `profile/history`, a JSON record of
// which version was current when. Kept by Tonic's Owner Tools (TON-0007),
// never read to serve, and unsigned: tampering with it moves prune timing only.
// Every run first reconciles it with the pointer, so an interrupted run
// heals. Pure.

/** How long a version that stopped being current is kept (D-48). */
export const RETENTION_DAYS = 90;

const DAY_MS = 86_400_000;

export type HistoryRow = { readonly version: string; readonly from: string; readonly until: string | null };

const VERSION = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isRow(r: unknown): r is HistoryRow {
  if (r === null || typeof r !== "object") return false;
  const { version, from, until } = r as Record<string, unknown>;
  return typeof version === "string" && VERSION.test(version) && typeof from === "string" && ISO.test(from) && (until === null || (typeof until === "string" && ISO.test(until)));
}

/** The rows of a stored history; an unreadable one reads as empty and says so (reconcile rebuilds it). */
export function parseHistory(text: string | null): { rows: HistoryRow[]; readable: boolean } {
  if (text === null) return { rows: [], readable: true };
  try {
    const v = JSON.parse(text) as unknown;
    const rows = (v as { rows?: unknown } | null)?.rows;
    if (Array.isArray(rows) && rows.every(isRow)) return { rows: rows.map((r) => ({ version: r.version, from: r.from, until: r.until })), readable: true };
  } catch {
    // falls through: unreadable
  }
  return { rows: [], readable: false };
}

export function historyText(rows: readonly HistoryRow[]): string {
  return JSON.stringify({ rows });
}

/** `rows` after the pointer moves to `to` at `now`: every open row closes, and `to` opens. */
export function moveHistory(rows: readonly HistoryRow[], to: string, now: string): HistoryRow[] {
  const out = rows.map((r) => (r.until === null && r.version !== to ? { ...r, until: now } : r));
  if (!out.some((r) => r.version === to && r.until === null)) out.push({ version: to, from: now, until: null });
  return out;
}

/**
 * `rows` made to agree with the pointer and storage at `now`: exactly the
 * current version open; other open rows closed; a stored version history
 * doesn't know entered as not current from now; rows for versions no
 * longer stored dropped. `repaired` counts the rows changed.
 */
export function reconcileHistory(rows: readonly HistoryRow[], current: string | null, stored: readonly string[], now: string): { rows: HistoryRow[]; repaired: number } {
  let repaired = 0;
  const have = new Set(stored);
  const out: HistoryRow[] = [];
  for (const r of rows) {
    if (!have.has(r.version) && r.version !== current) {
      repaired++;
      continue;
    }
    if (r.until === null && r.version !== current) {
      out.push({ ...r, until: now });
      repaired++;
    } else out.push(r);
  }
  if (current !== null && !out.some((r) => r.version === current && r.until === null)) {
    out.push({ version: current, from: now, until: null });
    repaired++;
  }
  for (const v of stored) {
    if (!out.some((r) => r.version === v)) {
      out.push({ version: v, from: now, until: now });
      repaired++;
    }
  }
  return { rows: out, repaired };
}

/**
 * The stored versions due for deletion at `now`: not current (as read
 * fresh), stopped being current at least RETENTION_DAYS ago.
 */
export function planPrune(rows: readonly HistoryRow[], current: string | null, stored: readonly string[], now: string): string[] {
  const have = new Set(stored);
  const cutoff = Date.parse(now) - RETENTION_DAYS * DAY_MS;
  const due = new Set<string>();
  for (const r of rows) {
    if (r.version === current || !have.has(r.version) || r.until === null) continue;
    if (Date.parse(r.until) <= cutoff) due.add(r.version);
  }
  // A version with any open or recent row is not due.
  for (const r of rows) if (r.until === null || Date.parse(r.until) > cutoff) due.delete(r.version);
  return [...due].sort();
}
