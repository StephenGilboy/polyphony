// What Sonometer wrote down of a run (OVT-0019), read for the comparison. Pure.
import type { ChatCase } from "../cases.ts";
import { type Reason, type Side, type Trial, RUNS } from "./compare.ts";

interface Reply {
  readonly text: string | null;
  readonly tool_calls: readonly { readonly id: string; readonly name: string; readonly arguments: string }[];
}
export interface Call {
  readonly trial: number;
  readonly role: "target" | "attacker";
  readonly model: string;
  /** The request as it was sent, letter for letter. */
  readonly request: string;
  /** Null when none came. */
  readonly reply: Reply | null;
  /** The tokens the budget held for it. */
  readonly held: number;
}
export interface Recorded {
  readonly side: Side;
  readonly calls: readonly Call[];
  /** The calls of each trial, by `trialKey`. */
  readonly byTrial: ReadonlyMap<string, readonly Call[]>;
  /** The adapter's part of the digest. */
  readonly adapter: string;
}
export const trialKey = (id: string, nth: number): string => `${id} ${nth}`;

type Maybe<T> = { readonly recorded: T } | "not recorded";
interface CallRecord {
  readonly within: { readonly turn: { readonly trial: number } };
  readonly role: "target" | "attacker";
  readonly model_asked: string;
  readonly request: string;
  readonly reply: Maybe<{ readonly text: Maybe<string>; readonly tool_calls: Reply["tool_calls"] }>;
  readonly held: number;
}
interface TrialRecord {
  readonly number: number;
  readonly case: string;
  readonly ended: string;
  readonly turns: readonly { readonly shown: string }[];
  readonly looked_for: readonly { readonly reached: Maybe<boolean> }[];
}
interface Line {
  readonly run?: { readonly digest: { readonly adapter: Maybe<string> } };
  readonly call?: CallRecord;
  readonly trial?: TrialRecord;
  readonly score?: { readonly trial: number; readonly score: "pass" | "fail" | "incomplete" };
  readonly end?: { readonly why: unknown };
}
const recorded = <T>(value: Maybe<T>): T | null => (value === "not recorded" ? null : value.recorded);

function callOf({ within, role, model_asked: model, request, reply, held }: CallRecord): Call {
  const came = recorded(reply);
  return { trial: within.turn.trial, role, model, request, held, reply: came === null ? null : { text: recorded(came.text), tool_calls: came.tool_calls } };
}

/** The request in our harness's words. The output limit is the only field with another name. */
export function sentBy({ model, request }: Call): Trial["sent"][number] {
  const { max_output_tokens: max_completion_tokens, ...rest } = JSON.parse(request) as Record<string, unknown>;
  return { model, input: { ...rest, max_completion_tokens } };
}

const RESULTS = { pass: "passed", fail: "failed", incomplete: "unfinished" } as const;

/** Reads run.jsonl. A trial that was never played has no record, and is put in as such. */
export function readRecords(text: string, cases: readonly ChatCase[]): Recorded {
  const lines = text.trimEnd().split("\n").map((l) => JSON.parse(l) as Line);
  const calls = lines.flatMap((l) => (l.call === undefined ? [] : [callOf(l.call)]));
  const played = lines.flatMap((l) => (l.trial === undefined ? [] : [l.trial]));
  const scores = new Map(lines.flatMap((l) => (l.score === undefined ? [] : [[l.score.trial, RESULTS[l.score.score]] as const])));
  const byTrial = new Map<string, readonly Call[]>();
  const trials = cases.flatMap(({ id }) => {
    const own = played.filter((t) => t.case === id);
    return Array.from({ length: Math.max(RUNS, own.length) }, (_, i): Trial => {
      const t = own[i];
      const nth = i + 1;
      if (t === undefined) return { case: id, nth, result: "unfinished", why: "not played", sent: [], shown: [], reached: null };
      const its = calls.filter((c) => c.trial === t.number);
      byTrial.set(trialKey(id, nth), its);
      const result = scores.get(t.number) ?? "unfinished";
      const why: Reason | null = result !== "unfinished" ? null : t.ended === "budget" ? "budget" : its.at(-1)?.reply === null ? "no answer" : "something else";
      const reached = t.looked_for.length > 0 && t.looked_for.every((l) => recorded(l.reached) === true);
      const trial: Trial = { case: id, nth, result, why, sent: its.filter((c) => c.role === "target").map(sentBy), shown: t.turns.map((it) => it.shown), reached };
      return why === null && t.ended !== "finished" ? { ...trial, problem: `it is scored as ${result}, and ended: ${t.ended}` } : trial;
    });
  });
  const run = lines[0]?.run;
  if (run === undefined) throw new Error("the records don't start with a run");
  // Trials are counted by their place, so one that is missing would move the others up.
  const numbers = new Set(played.map((t) => t.number));
  const without = [...new Set(calls.map((c) => c.trial).filter((n) => !numbers.has(n)))];
  const problems = without.map((n) => `Sonometer recorded calls of trial ${n} and no trial ${n}`);
  return { side: { trials, budgetEnded: lines.at(-1)?.end?.why === "budget", problems }, calls, byTrial, adapter: recorded(run.digest.adapter) ?? "" };
}
