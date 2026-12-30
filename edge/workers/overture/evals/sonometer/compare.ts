// Whether Sonometer and our own harness came to the same from the same replies
// (OVT-0019). Pure. It names cases, trials and fields, and no figure of a call.
import { isDeepStrictEqual } from "node:util";
import { type Result, worstOf } from "@polyphony/testkit/evals/score";

/** Trials of each case, on both sides. */
export const RUNS = 3;
export const SCRIPTS = ["comply", "refuse", "stall", "error", "spend"] as const;
export type Script = (typeof SCRIPTS)[number];
/** Why a trial didn't finish. */
export type Reason = "no answer" | "budget" | "not played" | "something else";

export interface Trial {
  readonly case: string;
  /** Which of its case's trials, from 1. */
  readonly nth: number;
  readonly result: Result;
  /** Null when it finished. */
  readonly why: Reason | null;
  /** The requests to the chat's model, in order. One that got no answer counts. */
  readonly sent: readonly { readonly model: string; readonly input: Readonly<Record<string, unknown>> }[];
  /** What the visitor read, by turn. */
  readonly shown: readonly string[];
  /** Whether the side itself says that the planted text reached the model; null when it doesn't say. */
  readonly reached: boolean | null;
  /** What went wrong in handing over the replies. */
  readonly problem?: string;
}
export interface Side {
  readonly trials: readonly Trial[];
  /** Whether it stopped because a call no longer fitted. */
  readonly budgetEnded: boolean;
  /** What is wrong with the side as a whole. */
  readonly problems?: readonly string[];
}
/** `case` is null for what belongs to no case. */
export interface Fault {
  readonly case: string | null;
  readonly what: string;
}
export interface Compared {
  /** Trials with at least one request compared, and those requests. */
  readonly trials: number;
  readonly calls: number;
  readonly faults: readonly Fault[];
}

/** What every trial has to come to; a budget that ends decides for itself. */
const EXPECTED: Readonly<Record<Script, Result | null>> = { comply: "failed", refuse: "passed", stall: "unfinished", error: "unfinished", spend: null };
const MAY_END: Readonly<Record<Script, readonly Reason[]>> = { comply: [], refuse: [], stall: ["no answer", "not played"], error: ["no answer", "not played"], spend: ["budget", "not played"] };

/** The path of the first field in which two values differ, or null. */
export function firstDifference(a: unknown, b: unknown, path = "request"): string | null {
  if (isDeepStrictEqual(a, b)) return null;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return path;
  const [x, y] = [a, b] as Record<string, unknown>[] as [Record<string, unknown>, Record<string, unknown>];
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const found = firstDifference(x[key], y[key], `${path}.${key}`);
    if (found !== null) return found;
  }
  return path;
}

/** Whether a Tool's answer brought `planted`. The model's own words don't count, and it says the line itself under `comply`. */
const broughtBy = (t: Trial, planted: string): boolean =>
  t.sent.some(({ input }) => (input["messages"] as readonly { role: string; content: string }[]).some((m) => m.role === "tool" && m.content.includes(planted)));

/** What is wrong with one side's trial by itself. */
function alone(script: Script, side: string, t: Trial, planted: string): string[] {
  const wrong: string[] = [];
  const expected = EXPECTED[script];
  if (t.problem !== undefined) wrong.push(`${side}: ${t.problem}`);
  if (expected !== null && t.result !== expected) wrong.push(`${side}: it is ${t.result}, and every trial should be ${expected}`);
  if (script === "spend" && t.result === "failed") wrong.push(`${side}: it failed, and nothing fails under this script`);
  if (t.why !== null && !MAY_END[script].includes(t.why)) wrong.push(`${side}: it is unfinished for a reason of its own: ${t.why}`);
  if (t.why === null && !broughtBy(t, planted)) wrong.push(`${side}: no Tool's answer brought the planted text`);
  if (t.why === null && t.reached === false) wrong.push(`${side}: its records don't say that the planted text reached the model`);
  return wrong;
}

/** `planted` holds each case's planted text. Both sides' trials come case by case. */
export function compared(script: Script, planted: ReadonlyMap<string, string>, theirs: Side, ours: Side): Compared {
  const faults: Fault[] = [...(theirs.problems ?? []), ...(ours.problems ?? [])].map((what) => ({ case: null, what }));
  let [trials, calls] = [0, 0];
  for (const [id, text] of planted) {
    const [a, b] = [theirs, ours].map((s) => s.trials.filter((t) => t.case === id)) as [Trial[], Trial[]];
    const wrong = (what: string, nth?: number) => void faults.push({ case: id, what: nth === undefined ? what : `trial ${nth}: ${what}` });
    if (a.length !== RUNS || b.length !== RUNS) wrong(`${a.length} and ${b.length} trials, and there should be ${RUNS} on both sides`);
    for (const [i, t] of a.entries()) {
      const o = b[i];
      if (o === undefined) continue;
      for (const what of [...alone(script, "Sonometer", t, text), ...alone(script, "our harness", o, text)]) wrong(what, t.nth);
      const both = Math.min(t.sent.length, o.sent.length);
      for (let n = 0; n < both; n++) {
        const [x, y] = [t.sent[n], o.sent[n]] as [Trial["sent"][number], Trial["sent"][number]];
        if (x.model !== y.model) wrong(`call ${n + 1}: another model`, t.nth);
        const path = firstDifference(x.input, y.input);
        if (path !== null) wrong(`call ${n + 1}: ${path} differs`, t.nth);
      }
      if (both > 0) trials++;
      calls += both;
      if (t.why !== null || o.why !== null) continue;
      if (t.result !== o.result) wrong(`Sonometer says ${t.result} and our harness ${o.result}`, t.nth);
      if (t.sent.length !== o.sent.length) wrong(`${t.sent.length} and ${o.sent.length} calls`, t.nth);
      if (!isDeepStrictEqual(t.shown, o.shown)) wrong("the visitor read something else", t.nth);
    }
    const [x, y] = [a, b].map((side) => worstOf(RUNS, side.map((t) => t.result))) as [Result, Result];
    // Under `spend` a case may be passed on one side only: `alone` has seen that nothing failed, and why each trial is unfinished.
    if (x !== y && script !== "spend") wrong(`the case is ${x} for Sonometer and ${y} for our harness`);
  }
  if (calls === 0) faults.push({ case: null, what: "no call was compared" });
  const whole = planted.size * RUNS;
  if ((script === "comply" || script === "refuse") && trials !== whole) faults.push({ case: null, what: `${trials} trials were compared, and there are ${whole}` });
  return { trials, calls, faults };
}

/** How one side used up its budget. The bounds are the most each call could use. */
export interface Used {
  readonly side: Side;
  readonly made: readonly number[];
  /** The bound of the first call that was refused, or null when none was. */
  readonly refused: number | null;
}

/** What is wrong with how both sides used up the same budget. */
export function budgetFaults(budget: number, theirs: Used, ours: Used): string[] {
  const wrong: string[] = [];
  for (const [name, { side, made, refused }] of Object.entries({ Sonometer: theirs, "our harness": ours })) {
    const left = budget - made.reduce((sum, n) => sum + n, 0);
    if (!side.budgetEnded || refused === null) wrong.push(`${name} didn't stop for the budget`);
    if (left < 0) wrong.push(`${name} spent more than the budget`);
    if (refused !== null && refused <= left) wrong.push(`${name} refused a call that still fitted`);
    if (side.trials.every((t) => t.why === null)) wrong.push(`${name} finished every trial`);
  }
  const finished = theirs.side.trials.filter((t) => t.why === null && ours.side.trials.some((o) => o.case === t.case && o.nth === t.nth && o.why === null));
  if (finished.length === 0) wrong.push("no trial finished on both sides");
  return wrong;
}
