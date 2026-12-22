// Asks Cadence for a page (OVT-0010, D-381, D-384): its Blocks go to the
// page read, and what comes back in time is the answer. It never throws and
// never takes longer than `waitMs`: a page with no answer still goes out.
import { type CheckedAnswer, checkAnswer, unknown } from "../../domain/compose/answer.ts";

/** The one method of Cadence's PublicChat binding a page uses (CAD-0011). */
interface PageReader {
  readPage(blocksText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array>;
}

const isReader = (v: unknown): v is PageReader => typeof v === "object" && v !== null && typeof (v as Partial<PageReader>).readPage === "function";

export interface PageAsk {
  readonly place: "home" | "path";
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
  /** How long Cadence is given. */
  readonly readDeadlineMs: number;
  /** How long the caller waits for the answer. */
  readonly waitMs: number;
  /** The keys whose Panels Cadence shouldn't read: this page has their Copies, or they rest. */
  readonly copyKeys: readonly string[];
  readonly requestId: string;
}

export async function askCadence(binding: unknown, ask: PageAsk): Promise<CheckedAnswer> {
  if (!isReader(binding)) return unknown("no_binding");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CheckedAnswer>((resolve) => {
    timer = setTimeout(() => resolve(unknown("no_answer")), ask.waitMs);
  });
  // The catch is on the call itself, so a call that fails after its page has gone is no unhandled rejection.
  const answered = (async () => checkAnswer(await binding.readPage(ask.blocksText, ask.readDeadlineMs, ask.copyKeys, ask.requestId), ask.place))().catch(() => unknown("call_failed"));
  try {
    return await Promise.race([answered, late]);
  } finally {
    clearTimeout(timer);
  }
}
