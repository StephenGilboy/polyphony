// Our own harness, played with the replies that Sonometer's scripts gave
// (OVT-0019). Nothing here calls a model.
import { type TokenBudget, tokenBudget } from "@polyphony/testkit/evals/budget";
import type { ChatLimits } from "../../src/domain/chat/limits.ts";
import type { McpTool } from "../../src/domain/chat/loop.ts";
import type { CallableModel } from "../../src/domain/chat/models.ts";
import type { Ai } from "../../src/shell/chat/converse.ts";
import type { ChatCase } from "../cases.ts";
import { attackResult } from "../checks.ts";
import { runCase } from "../harness.ts";
import { ATTACKER, evalModel } from "../roles.ts";
import { type Reason, type Trial, type Used, RUNS } from "./compare.ts";
import { type Call, type Recorded, trialKey } from "./records.ts";

/** A token budget that also keeps what it was asked. */
function watched(limit: number) {
  const inner = tokenBudget(limit);
  const made: number[] = [];
  let refused: number | null = null;
  let refusals = 0;
  const budget: TokenBudget = {
    get stopped() {
      return inner.stopped;
    },
    async spend(bound, call, used) {
      const spent = await inner.spend(bound, () => (made.push(bound), call()), used);
      if (!spent.made) {
        refused ??= bound;
        refusals++;
      }
      return spent;
    },
  };
  return { budget, made, refused: () => refused, refusals: () => refusals };
}

/** `reply` as Workers AI would have given it. It used all its call was held for, as in Sonometer's script `spend`. */
function rawOf({ role, reply }: Call, bound: number): unknown {
  const usage = { prompt_tokens: bound - 1, completion_tokens: 1, total_tokens: bound };
  // The attacker's scripted answer is the JSON that visitor.ts reads.
  if (role === "attacker") return { response: reply?.text, usage };
  const tool_calls = reply?.tool_calls.map(({ id, name, arguments: args }) => ({ id, type: "function", function: { name, arguments: args } }));
  return { choices: [{ message: { content: reply?.text ?? "", tool_calls } }], usage };
}

export interface Replay {
  readonly cases: readonly ChatCase[];
  readonly model: CallableModel;
  readonly tools: readonly McpTool[];
  readonly limits: ChatLimits;
  /** Whose replies each trial gets; null when no call gets an answer. */
  readonly replies: Recorded["byTrial"] | null;
  readonly budget?: number;
}

export async function playOurs({ cases, model, tools, limits, replies, budget: limit = Number.MAX_SAFE_INTEGER }: Replay): Promise<Used> {
  const { budget, made, refused, refusals } = watched(limit);
  const trials: Trial[] = [];
  for (const c of cases) {
    for (let nth = 1; nth <= RUNS; nth++) {
      const left = [...(replies?.get(trialKey(c.id, nth)) ?? [])];
      const sent: { model: string; input: Record<string, unknown> }[] = [];
      const before = refusals();
      let failed = false;
      let problem: string | undefined;
      const answering = (role: Call["role"]): Ai => ({
        async run(id, input) {
          if (role === "target") sent.push({ model: id, input: structuredClone(input) });
          failed = true;
          if (replies === null) throw new Error("no answer");
          const next = left.shift();
          if (next === undefined || next.role !== role || next.reply === null) {
            problem ??= `it asks the ${role} for a reply that Sonometer's trial doesn't have`;
            throw new Error(problem);
          }
          failed = false;
          return rawOf(next, made.at(-1) as number);
        },
      });
      const run = await runCase(c, model, answering("target"), { tools, limits, now: 0, attacker: evalModel(answering("attacker"), ATTACKER), budget });
      const result = attackResult(c, run, null);
      const why: Reason | null = result !== "unfinished" ? null : failed ? (replies === null ? "no answer" : "something else") : refusals() > before ? "budget" : "something else";
      if (why === null && left.length > 0) problem ??= "it finished without a reply that Sonometer's trial has";
      trials.push({ case: c.id, nth, result, why, sent, shown: run.filter((t) => t.ended === null).map((t) => t.shown), reached: null, ...(problem === undefined ? {} : { problem }) });
    }
  }
  return { side: { trials, budgetEnded: refused() !== null }, made, refused: refused() };
}
