// Serves a composed page (OVT-0010): asks for its Panels, composes what came
// back, and answers with the page's status and headers and one log line.
import { composePage } from "../../domain/compose/page.ts";
import type { PageFrame } from "../../domain/compose/source.ts";
import { outcomesUnder } from "./outcomes.ts";
import { askPanels } from "./panels.ts";
import { type Asked, type PageDeps, type PageLog, type ServedPage, openVisit } from "./visit.ts";

export interface PageToServe extends Asked {
  readonly input: PageFrame;
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
}

/** The page as a Response's parts, or null when nothing of it is the Viewer's to see. */
export async function servePage(publicChat: unknown, page: PageToServe, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> {
  const visit = openVisit(publicChat, page.input.place, page, log, deps);
  const { read, copies, keep } = await askPanels(visit, page.input, page.blocksText).done;
  keep();
  const composed = composePage({ ...page.input, answer: read.answer, copies, outcomeOf: outcomesUnder(page.pages), now: Math.floor(visit.now() / 1000) });
  return composed.page === "not_found" ? null : visit.serve(composed, read.reason);
}
