// Asks Cadence for a page (OVT-0010, OVT-0011, D-381, D-384): the page
// itself from its source, and its Blocks' Panels. What comes back in time is
// the answer. Nothing here throws or takes longer than `waitMs`: a page with
// no answer still goes out.
import { type CheckedAnswer, checkAnswer, unknown } from "../../domain/compose/answer.ts";
import { type DraftAnswer, checkDraftAnswer } from "../../domain/draft-answer.ts";
import { type SourceAnswer, checkSource } from "../../domain/compose/source.ts";

/** The methods of Cadence's PublicChat binding a page uses (CAD-0011, FUG-0019). */
interface PageReader {
  readPage(blocksText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array>;
  readDraft(secret: string, deadlineMs: number, requestId: string): Promise<Uint8Array>;
  readSource(kind: string, argsText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array>;
}

const can = <M extends keyof PageReader>(v: unknown, method: M): v is Pick<PageReader, M> => typeof v === "object" && v !== null && typeof (v as Partial<PageReader>)[method] === "function";

export interface ReadTimes {
  /** How long Cadence is given. */
  readonly deadlineMs: number;
  /** How long the caller waits for the answer: longer, or a Motif that hangs would look like a Cadence that does. */
  readonly waitMs: number;
}

export interface PageAsk extends ReadTimes {
  readonly place: "home" | "path";
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
  /** The keys whose Panels Cadence shouldn't read: this page has their Copies, or they rest. */
  readonly copyKeys: readonly string[];
  readonly requestId: string;
}

export async function askCadence(binding: unknown, ask: PageAsk): Promise<CheckedAnswer> {
  if (!can(binding, "readPage")) return unknown("no_binding");
  return inTime(async () => checkAnswer(await binding.readPage(ask.blocksText, ask.deadlineMs, ask.copyKeys, ask.requestId), ask.place), unknown, ask.waitMs);
}

export interface SourceAsk extends ReadTimes {
  /** A page source kind of Counterpoint's list, and its arguments as JSON. */
  readonly kind: string;
  readonly argsText: string;
  /** The source's own key when it shouldn't be read, only its Motif's state told. */
  readonly copyKeys: readonly string[];
  readonly requestId: string;
}

export async function askSource(binding: unknown, ask: SourceAsk): Promise<SourceAnswer> {
  const nothing = (reason: string): SourceAnswer => ({ type: "unknown", reason });
  if (!can(binding, "readSource")) return nothing("no_binding");
  return inTime(async () => checkSource(await binding.readSource(ask.kind, ask.argsText, ask.deadlineMs, ask.copyKeys, ask.requestId)), nothing, ask.waitMs);
}

/** The draft behind a link (FUG-0019). The secret goes to Cadence and nowhere else. */
export async function askDraft(binding: unknown, secret: string, ask: ReadTimes & { readonly requestId: string }): Promise<DraftAnswer> {
  const nothing = (reason: string): DraftAnswer => ({ draft: "unavailable", reason });
  if (!can(binding, "readDraft")) return nothing("no_binding");
  return inTime(async () => checkDraftAnswer(await binding.readDraft(secret, ask.deadlineMs, ask.requestId)), nothing, ask.waitMs);
}

async function inTime<A>(call: () => Promise<A>, nothing: (reason: string) => A, waitMs: number): Promise<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<A>((resolve) => {
    timer = setTimeout(() => resolve(nothing("no_answer")), waitMs);
  });
  // The catch is on the call itself, so a call that fails after its page has gone is no unhandled rejection.
  const answered = call().catch(() => nothing("call_failed"));
  try {
    return await Promise.race([answered, late]);
  } finally {
    clearTimeout(timer);
  }
}
