// The times a composed page is built under (OVT-0010, D-384, D-452),
// and PAGES, the switch that turns composed pages on. Pure. The times guard
// nothing, so they are constants here and not deploy config; the limit on
// page reads is Cadence's, and stays private (D-442).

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
  /** How long a saved copy shows without a read: the longest a change in Fugue takes to show. */
  readonly copyFreshSecs: number;
  /** How old a saved copy may be when its Motif fails. */
  readonly copyStaleSecs: number;
  /** How long a key rests after a failed read, and what Retry-After says. */
  readonly retrySecs: number;
}

/** The times of every composed page, in every environment. */
export const PAGE_TIMES: PagesConfig = Object.freeze({
  pageDeadlineMs: 3_000,
  readDeadlineMs: 2_500,
  sourceDeadlineMs: 1_250,
  refreshDeadlineMs: 10_000,
  copyFreshSecs: 60,
  copyStaleSecs: 86_400,
  retrySecs: 30,
});

export type PagesSwitch = "on" | "off" | "malformed";

/** PAGES read: only `on` turns composed pages on. Left out, empty or `off`, the home page needs no Motif and asks for none; anything else is off too, and the shell logs it. */
export function pagesSwitch(v: unknown): PagesSwitch {
  if (v === "on") return "on";
  return v === undefined || v === "" || v === "off" ? "off" : "malformed";
}
