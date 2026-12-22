// What Cadence's page read answered (OVT-0010, D-384, D-395), as the
// composer takes it. Pure. Anything but a whole, well-formed answer is
// `unknown`: without Lockdown, a plan and the Motifs' states from this
// request, nothing of a Motif's may show. Whether a Panel's value has its
// kind's shape is the kind's own reader's to say.
import type { MotifState, PagePlan, PlanItem, ReadResult } from "@polyphony/counterpoint";
import type { PageAnswer, PanelResult } from "./page.ts";

/** An answer, with a fixed code for the log when it isn't a plan or Lockdown. */
export interface CheckedAnswer {
  readonly answer: PageAnswer;
  readonly reason: string | null;
}

export const unknown = (reason: string): CheckedAnswer => ({ answer: { type: "unknown" }, reason });

const BAD = unknown("bad_answer");
export const STATES: ReadonlySet<unknown> = new Set<MotifState>(["Online", "Degraded", "Offline", "Disabled"]);
const UNANSWERED: ReadonlySet<unknown> = new Set(["refused", "opaque", "failed", "not_read"] satisfies ReadResult["type"][]);
/** Cadence's own code words for how a read ended. */
const CODE = /^[a-z]+(?:_[a-z]+)*$/;
export const codeOf = (v: unknown): string => (typeof v === "string" && v.length <= 32 && CODE.test(v) ? v : "unknown_code");

type Fields = Readonly<Record<string, unknown>>;
export const fields = (v: unknown): Fields | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Fields) : null);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The bytes readPage answered, for a page at `place`. */
export function checkAnswer(bytes: unknown, place: "home" | "path"): CheckedAnswer {
  const a = fields(parsed(bytes));
  if (a === null) return BAD;
  if (a.lockdown === "on") return { answer: { type: "paused" }, reason: null };
  if (a.lockdown === "unknown") return unknown("lockdown_unknown");
  // Cadence stopped before it asked about Lockdown, so nobody has said it is off.
  if (a.lockdown === undefined && a.problem !== undefined) return unknown("problem");
  if (a.lockdown !== "off") return BAD;
  if (a.problem !== undefined) return { answer: { type: "unplanned" }, reason: "problem" };
  const [plan, motifs, panels] = [planOf(a.plan, place), statesOf(a.motifs), panelsOf(a.panels)];
  return plan === null || motifs === null || panels === null ? BAD : { answer: { type: "planned", plan, motifs, panels }, reason: null };
}

export function parsed(bytes: unknown): unknown {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

function planOf(v: unknown, place: "home" | "path"): PagePlan | null {
  const p = fields(v);
  if (p?.type === "spine_only") return { type: "spine_only" };
  // `/` always has a page, so there it is no answer.
  if (p?.type === "not_found") return place === "path" ? { type: "not_found" } : null;
  if (p?.type !== "page" || !Array.isArray(p.items)) return null;
  return p.items.every(isItem) ? { type: "page", items: p.items } : null;
}

function isItem(v: unknown): v is PlanItem {
  const i = fields(v);
  if (i?.type === "own") return count(i.own);
  if (i?.type !== "panel" || typeof i.kind !== "string" || !count(i.section)) return false;
  return i.read === undefined || i.read === null || typeof fields(i.read)?.tool === "string";
}

function statesOf(v: unknown): Readonly<Record<string, MotifState>> | null {
  const m = fields(v);
  if (m === null || !Object.values(m).every((s) => STATES.has(s))) return null;
  // No prototype, so a name like `constructor` finds no state.
  return Object.assign(Object.create(null) as Record<string, MotifState>, m);
}

function panelsOf(v: unknown): readonly PanelResult[] | null {
  if (!Array.isArray(v)) return null;
  const out = v.map((p): PanelResult | null => {
    const f = fields(p);
    const read = readOf(f?.read);
    if (f === null || read === null || !count(f.section) || typeof f.key !== "string") return null;
    return { section: f.section, key: f.key, read, code: codeOf(f.code), value: f.value };
  });
  return out.every((p) => p !== null) ? out : null;
}

export function readOf(v: unknown): ReadResult | null {
  const r = fields(v);
  if (r?.type === "answered") return count(r.items) ? { type: "answered", items: r.items } : null;
  return UNANSWERED.has(r?.type) ? ({ type: r?.type } as ReadResult) : null;
}
