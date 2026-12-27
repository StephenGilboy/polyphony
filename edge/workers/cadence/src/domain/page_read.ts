// The page read's rules (CAD-0011, D-382, D-384, D-394). Pure. How one
// Panel's read ends is one table: only an end that names a clear no is
// `refused`, because `refused` makes Overture delete its Copy; an end or an
// error this file doesn't know is `failed`. Every code is a fixed word, so
// nothing a Motif wrote reaches the answer or a log line except an accepted
// value. Which Panels are read, and whether an answer has its kind's shape,
// is Counterpoint's (planPage, checkPanelAnswer).
import { type AnyToolResult, type CounterpointError, type MotifState, type PagePlan, type PanelAnswerRefusal, type ReadResult, checkPanelAnswer } from "@polyphony/counterpoint";
import { MAX_FRESH_KEYS, MAX_FRESH_KEY_CHARS } from "./limits.ts";

/** The page read's reserved Grant (D-382): its claims' grant, so Motifs and logs tell it from the chat. */
export const PAGE_GRANT = "page";

/** What a page's reads count on (FU-852): the home page alone, the pages of draft links (FUG-0019), or every other page together, since anyone can make up addresses for those. */
export type PageCount = "page:home" | "page:path" | "page:draft";

/** The count for a Page's Blocks, which Counterpoint has already read. */
export function countOfBlocks(blocksText: string): PageCount {
  return (JSON.parse(blocksText) as { place?: unknown }).place === "home" ? "page:home" : "page:path";
}

/** The count for a page source's arguments, which Counterpoint has already read: Slot `home` is the home page. */
export function countOfSource(argsText: string): PageCount {
  return (JSON.parse(argsText) as { slot?: unknown }).slot === "home" ? "page:home" : "page:path";
}

/** Lockdown as the page read answers it: anything but Fermata's own "on" or "off" is unknown. */
export type LockdownAnswer = "on" | "off" | "unknown";

export function lockdownAnswer(answer: unknown): LockdownAnswer {
  return answer === "on" || answer === "off" ? answer : "unknown";
}

/** Whether `ms` can be a page's deadline: a positive whole number. */
export function isDeadline(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isSafeInteger(ms) && ms > 0;
}

/** Whether `keys` can be the Copy keys Overture holds fresh: a short list of short strings. What they match is decided by equality alone. */
export function areFreshKeys(keys: unknown): keys is readonly string[] {
  return Array.isArray(keys) && keys.length <= MAX_FRESH_KEYS && keys.every((k) => typeof k === "string" && k.length <= MAX_FRESH_KEY_CHARS);
}

/** Whether planPage refused the Blocks themselves (the caller's mistake), rather than failing on something of Cadence's own. */
export function blocksRefused(error: CounterpointError): boolean {
  return error.type === "PageBlocksTooLarge" || error.type === "MalformedPageBlocks" || error.type === "TooManyPageBlocks";
}

/** The Motif a planned read's Tool belongs to: Counterpoint's checked Tool name is `<motif>.<verb>`. */
export function motifOfTool(tool: string): string {
  return tool.slice(0, tool.indexOf("."));
}

/** How one read ended. */
export type ReadEnd =
  /** The Motif answered this, for a Panel of this kind. */
  | { readonly end: "answer"; readonly kind: string; readonly text: unknown }
  /** Counterpoint's call check refused it; `held` is whether the Motif's accepted manifest is in the routing table. */
  | { readonly end: "not_allowed"; readonly error: CounterpointError; readonly held: boolean }
  | { readonly end: "unrouted" }
  /** The page's time ran out, before (`sent` false) or during the call. */
  | { readonly end: "deadline"; readonly sent: boolean }
  | { readonly end: "transport" }
  /** The page's own limit, its limiter or keys, or its read ceiling: no call was made. */
  | { readonly end: "limited" | "unavailable" | "over_ceiling" }
  /** Its answer was accepted, but the page had no room left for it. */
  | { readonly end: "page_too_large" }
  /** Overture holds its Copy fresh, so no read was made. */
  | { readonly end: "fresh_copy" }
  | { readonly end: "internal" };

export type ReadCode =
  | "ok"
  | "invalid_arguments"
  | "opaque"
  | "not_offered"
  | "unrouted"
  | "motif_unavailable"
  | "registry_unavailable"
  | "deadline"
  | "transport"
  | "motif_error"
  | "limited"
  | "unavailable"
  | "over_ceiling"
  | "page_too_large"
  | "fresh_copy"
  | "internal"
  | PanelAnswerRefusal;

/** One read's result, as each Panel that asked for it gets it: the value only when it was answered. */
export type ReadOutcome = { readonly read: ReadResult; readonly code: ReadCode; readonly value?: Readonly<Record<string, unknown>> };

const refused = (code: ReadCode): ReadOutcome => ({ read: { type: "refused" }, code });
const failed = (code: ReadCode): ReadOutcome => ({ read: { type: "failed" }, code });

/** The plan's table (CAD-0011, "How a read ends"). */
export function readResultOf(e: ReadEnd): ReadOutcome {
  switch (e.end) {
    case "answer":
      return answerResult(e.kind, e.text);
    case "not_allowed":
      switch (e.error.type) {
        case "ScopeNotGranted":
          return refused("not_offered");
        case "UnknownTool":
          return e.held ? refused("not_offered") : failed("unrouted");
        case "MotifUnavailable":
          return failed("motif_unavailable");
        case "RegistryUnavailable":
          return failed("registry_unavailable");
        default:
          return failed("internal");
      }
    case "unrouted":
    case "deadline":
    case "transport":
    case "limited":
    case "unavailable":
    case "over_ceiling":
    case "page_too_large":
      return failed(e.end);
    case "fresh_copy":
      return { read: { type: "not_read" }, code: "fresh_copy" };
    default:
      return failed("internal");
  }
}

/** A Motif's answer text, judged by Counterpoint first: an answer it can't read is never taken for a no. */
function answerResult(kind: string, text: unknown): ReadOutcome {
  if (typeof text !== "string") return failed("internal");
  let result: AnyToolResult;
  try {
    result = JSON.parse(text) as AnyToolResult;
  } catch {
    return failed("internal");
  }
  const checked = checkPanelAnswer(kind, result);
  if (!checked.ok) return failed("internal");
  if ("accepted" in checked.value) return { read: { type: "answered", items: checked.value.accepted.items }, code: "ok", value: checked.value.accepted.value };
  const why = checked.value.refused;
  if (why === "not_found") return refused("not_found");
  if (why !== "err_result" || result.kind !== "err") return failed(why);
  if (result.code === "not_found" || result.code === "invalid_arguments") return refused(result.code);
  // The Motif's own fixed refusal: only it knows why, so Overture serves no Copy (D-384).
  if (result.code === "internal" && result.message === "refused") return { read: { type: "opaque" }, code: "opaque" };
  return failed("motif_error");
}

const encoder = new TextEncoder();

/** The page's outcomes in its order with at most `maxBytes` of values, each as JSON in UTF-8: one that doesn't fit is failed, and a later one that does is kept. */
export function capValues(outcomes: readonly ReadOutcome[], maxBytes: number): ReadOutcome[] {
  // Panels that share a read share its value object, so each is measured once and counted every time.
  const sizes = new Map<object, number>();
  let room = maxBytes;
  return outcomes.map((o) => {
    if (o.value === undefined) return o;
    const size = sizes.get(o.value) ?? encoder.encode(JSON.stringify(o.value)).byteLength;
    sizes.set(o.value, size);
    if (size > room) return readResultOf({ end: "page_too_large" });
    room -= size;
    return o;
  });
}

/** One kept Panel that has a read, as the page read answers it. */
export type PanelReadAnswer = { readonly section: number; readonly key: string } & ReadOutcome;

/** Why a page or a source wasn't planned at all: no Motif was contacted. */
export type NotServed = { readonly problem: "bad_request" | "unavailable"; readonly lockdown?: "off" } | { readonly lockdown: "on" | "unknown" };

/** What readSource answers: a source that is hidden, unknown or malformed is the one `not_found`; otherwise its Motif's state, also when its Copy was fresh. */
export type SourceReadAnswer = NotServed | { readonly lockdown: "off"; readonly plan: "not_found" } | ({ readonly lockdown: "off"; readonly state: MotifState; readonly key: string } & ReadOutcome);

/** What readPage answers. */
export type PageReadAnswer =
  | NotServed
  | {
      readonly lockdown: "off";
      readonly plan: PagePlan;
      /** The state of each Motif a kept Panel reads. */
      readonly motifs: Readonly<Record<string, MotifState>>;
      readonly panels: readonly PanelReadAnswer[];
    };
