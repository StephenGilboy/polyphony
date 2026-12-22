// Serves a composed page (OVT-0010): asks Cadence, composes what came back,
// and answers with the page's status and headers and one log line. The line
// holds fixed words only: never the Blocks, a key, an argument or a Motif's
// text, nor how many Panels Cadence left out.
import type { PagesConfig } from "../../domain/compose/config.ts";
import { type PageInput, composePage } from "../../domain/compose/page.ts";
import { composedHeaders } from "../../domain/headers.ts";
import type { Format } from "../../domain/negotiate.ts";
import { renderPage } from "../../domain/render-html.ts";
import { renderMarkdownPage } from "../../domain/render-markdown.ts";
import { outcomesUnder } from "./outcomes.ts";
import { askCadence } from "./read.ts";

export type PageOutcome = "page_ok" | "page_degraded" | "page_paused" | "page_unavailable";
export const PAGE_OUTCOMES = ["page_ok", "page_degraded", "page_paused", "page_unavailable"] as const satisfies readonly PageOutcome[];

export interface PageLine {
  readonly request_id: string;
  readonly reason: string | null;
  readonly status: number;
  readonly duration_ms: number;
}

export interface PageToServe {
  readonly input: Omit<PageInput, "answer" | "copies" | "outcomeOf" | "now">;
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
  readonly pages: PagesConfig;
  readonly format: Format;
  readonly hsts: boolean;
  /** When the request arrived, in milliseconds. */
  readonly startedMs: number;
}

/** A log reason holds at most 128 characters, so a page names its first few. */
const MAX_REASONS = 3;

/** The page as a Response's parts, or null when nothing of it is the Viewer's to see. */
export async function servePage(publicChat: unknown, page: PageToServe, log: (outcome: PageOutcome, line: PageLine) => void): Promise<{ status: number; body: string; headers: Record<string, string> } | null> {
  const { input, pages, format, hsts, startedMs } = page;
  const requestId = crypto.randomUUID();
  const { answer, reason } = await askCadence(publicChat, {
    place: input.place,
    blocksText: page.blocksText,
    readDeadlineMs: pages.readDeadlineMs,
    waitMs: Math.max(0, startedMs + pages.pageDeadlineMs - Date.now()),
    requestId,
  });
  const composed = composePage({ ...input, answer, copies: new Map(), outcomeOf: outcomesUnder(pages), now: Math.floor(Date.now() / 1000) });
  if (composed.page === "not_found") return null;
  const body = format === "markdown" ? renderMarkdownPage(composed.view) : renderPage(composed.view);
  const outcome = composed.page === "paused" ? "page_paused" : composed.status === 503 ? "page_unavailable" : composed.degraded ? "page_degraded" : "page_ok";
  const reasons = reason === null ? composed.reasons.slice(0, MAX_REASONS) : [reason];
  log(outcome, { request_id: requestId, reason: reasons.length === 0 ? null : reasons.join(":"), status: composed.status, duration_ms: Date.now() - startedMs });
  return { status: composed.status, body, headers: composedHeaders(format, hsts, composed, pages.retrySecs) };
}
