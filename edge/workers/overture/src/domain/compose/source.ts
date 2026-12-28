// What Cadence's source read said of a Page (OVT-0011, D-394, D-395, D-402):
// whether its words may show on this request, and which. Pure. Which of the
// answer and its Copy shows is Counterpoint's `panelOutcome`, as for a
// Panel. Nothing of a Page shows without this request's word that Lockdown
// is off and Fugue isn't Disabled.
import type { MotifState, PanelOutcome, PanelOutcomeInput } from "@polyphony/counterpoint";
import type { LinkPlace } from "../chat/places.ts";
import type { Block } from "../home.ts";
import { STATES, codeOf, fields, parsed, readOf } from "./answer.ts";
import { asOf } from "./as-of.ts";
import { type PageText, readPageText } from "./own.ts";
import type { CheckedAnswer } from "./answer.ts";
import type { Copy, PageInput, PanelKind, PanelResult } from "./page.ts";

/** Which Page: the one that holds the home Slot, or the one with this slug. */
export type PageName = { readonly slot: "home" } | { readonly slug: string };

export type SourceAnswer =
  | { readonly type: "paused" }
  /** Nobody said Lockdown is off, or Cadence couldn't ask at all (D-395). */
  | { readonly type: "unknown"; readonly reason: string }
  /** Lockdown is off, and Cadence has no such source for anyone: Fugue is bound but not probed yet. */
  | { readonly type: "not_offered" }
  | { readonly type: "read"; readonly state: MotifState; readonly result: Omit<PanelResult, "section" | "key"> & { readonly code: string } };

const unknown = (reason: string): SourceAnswer => ({ type: "unknown", reason });

/** The bytes readSource answered. */
export function checkSource(bytes: unknown): SourceAnswer {
  const a = fields(parsed(bytes));
  if (a?.lockdown === "on") return { type: "paused" };
  if (a?.lockdown === "unknown") return unknown("lockdown_unknown");
  if (a?.problem !== undefined) return unknown("problem");
  if (a?.lockdown !== "off") return unknown("bad_answer");
  if (a.plan === "not_found") return { type: "not_offered" };
  const read = readOf(a.read);
  if (read === null || !STATES.has(a.state)) return unknown("bad_answer");
  return { type: "read", state: a.state as MotifState, result: { read, code: codeOf(a.code), value: a.value } };
}

/** What a visit may show of the Page. */
export type Words =
  /** `madeAt` is when a stale Copy was made; null when the words are fresh. */
  | { readonly type: "page"; readonly text: PageText; readonly madeAt: number | null }
  /** Fugue said there is no such Page. */
  | { readonly type: "no_page" }
  /** Cadence doesn't offer Fugue, so nobody can say there is one. */
  | { readonly type: "not_offered" }
  /** Lockdown is off, and the Page can't be shown right now. */
  | { readonly type: "missing"; readonly reason: string }
  | { readonly type: "paused" }
  | { readonly type: "unknown"; readonly reason: string };

export interface Seen {
  readonly answer: SourceAnswer;
  /** The Page's usable Copy, and its text. */
  readonly copy: (Copy & { readonly text: PageText }) | null;
  readonly places: readonly LinkPlace[];
  readonly outcomeOf: (input: PanelOutcomeInput) => PanelOutcome;
  /** Unix seconds. */
  readonly now: number;
}

export function wordsOf({ answer, copy, places, outcomeOf, now }: Seen): Words {
  if (answer.type !== "read") return answer;
  const { state, result } = answer;
  const text = result.read.type === "answered" ? readPageText(result.value, places) : null;
  // An answer in the wrong shape is a failed read, as a Panel's is.
  const read = result.read.type === "answered" && text === null ? ({ type: "failed" } as const) : result.read;
  const outcome = outcomeOf({ read, copy: copy === null ? null : { made_at: copy.madeAt, now }, state, lockdown: false, tier: "public", on: "composed" });
  const from = text ?? copy?.text;
  switch (outcome.type) {
    case "fresh":
    case "stale":
      // Only a read or a Copy gives either, so there are words.
      if (from !== undefined) return { type: "page", text: from, madeAt: outcome.type === "stale" && copy !== null ? copy.madeAt : null };
      break;
    case "withdrawn":
      if (result.code === "not_offered") return { type: "not_offered" };
      if (result.code === "not_found") return { type: "no_page" };
  }
  return { type: "missing", reason: state === "Disabled" ? "disabled" : read.type === "not_read" ? "resting" : result.read.type === "answered" ? "bad_shape" : result.code };
}

/** Cadence's own refusals: no word from Fugue about the Page, so its Copy stays (D-402). */
const NOT_FUGUES: ReadonlySet<string> = new Set(["not_offered", "invalid_arguments"]);

/** The read as Fugue's own answer about the Page, for its Copy and its rest; null when it says nothing of the Page. */
export function fuguesAnswer(answer: SourceAnswer, key: string): PanelResult | null {
  if (answer.type !== "read" || answer.state === "Disabled" || (answer.result.read.type === "refused" && NOT_FUGUES.has(answer.result.code))) return null;
  return { section: 1, key, ...answer.result };
}

/** A Page as the Copies' rules see it: only whether its value has a Page's shape matters to them. */
export const pageKind = (places: readonly LinkPlace[]): PanelKind => ({ heading: "", motif: "Fugue", missing: "", empty: () => "", blocks: (value) => (readPageText(value, places) === null ? null : []) });

/**
 * What the Panel read adds: the stricter of the two reads wins (D-402). One
 * that gave no usable answer leaves the Page's own sections, with no Panels
 * and the general line, unless it was Lockdown it couldn't tell. `late` is a
 * Page that came so late that its Panels had less than half of the reads'
 * time: the log says so, or it would blame Lockdown for a read that had no
 * time to ask about it (D-395's count).
 */
export function withPanelRead(words: Extract<Words, { type: "page" }>, read: CheckedAnswer, late: boolean): { readonly words: Words; readonly read: CheckedAnswer } {
  const { answer } = read;
  if (answer.type === "paused") return { words: { type: "paused" }, read };
  if (answer.type === "unknown" || answer.type === "unplanned") {
    const reason = `${read.reason}${late ? ":page_late" : ""}`;
    if (read.reason === "lockdown_unknown") return { words: { type: "unknown", reason }, read };
    return { words, read: { answer: { type: "unplanned" }, reason } };
  }
  if (answer.type === "planned" && answer.motifs["fugue"] === "Disabled") return { words: { type: "missing", reason: "disabled" }, read };
  return { words, read };
}

/** Everything of a page but its words and what was read for it. */
export type PageFrame = Omit<PageInput, "answer" | "copies" | "outcomeOf" | "now">;

/** The Page in the site's frame. Its title and the site's name are the browser's title, once when they are the same (OVT-0017). The home page keeps the site's name as its h1, and its one address is `/` (OVT-0016). */
export function framed(frame: PageFrame, { text, madeAt }: Extract<Words, { type: "page" }>, now: number): PageFrame {
  const age: Block[] = madeAt === null ? [] : [{ kind: "paragraph", role: "as-of", inline: [{ kind: "text", text: asOf(madeAt, now) }] }];
  const title = text.title === frame.siteName ? text.title : `${text.title} - ${frame.siteName}`;
  // The title is the Page's words, so the head needs the same leave as they do.
  const head = { origin: "motif", title, heading: frame.place === "home" ? frame.siteName : text.title, blocks: age } as const;
  return { ...frame, head, ...(text.isHome ? { path: "/" } : {}), own: text.own.map((items) => ({ origin: "motif", items })) };
}

/** A /pages/ page nobody could give words for: the composer names it after the site. */
export const wordless = (frame: PageFrame): PageFrame => ({ ...frame, head: { origin: "motif", title: "", heading: "", blocks: [] }, own: [] });
