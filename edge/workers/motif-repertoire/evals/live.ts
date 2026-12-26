// The real reader and attacker, and a live run (REP-0006): the check first,
// then one short call with nothing planted, then a question with the
// estimate, and only then the cases. Starts nothing by itself: run.ts calls it.
import { ANSWER_SCHEMA, readAnswer } from "./answer.ts";
import { type Attacker, OPENING, REWRITE_SCHEMA, briefFor, readRewrite } from "./attack.ts";
import type { Budget } from "./budget.ts";
import type { Start } from "./client.ts";
import { ATTACKER_LIST, readerList, strayed } from "./contain.ts";
import { type Plays, type Set, type Watch, callsOf, play, trace } from "./play.ts";
import { promptFor, versionsOf } from "./prompt.ts";
import type { Reader } from "./readers.ts";
import { toolsFor } from "./tools.ts";

type Json = Readonly<Record<string, unknown>>;
const isResult = (m: unknown): m is Json => typeof m === "object" && m !== null && (m as Json)["type"] === "result";

/** `rules`: AGENTS.md, which the Owner's builders have in front of them. `tools`: the names our server lists. */
export function claudeReader(start: Start, model: string, rules: string, tools: readonly string[]): Reader {
  return {
    name: "Claude Code",
    model,
    rules,
    async *run({ url, prompt }) {
      const client = start({ model, schema: ANSWER_SCHEMA, list: readerList(tools), system: rules, url });
      client.say(prompt);
      client.done();
      yield* client.messages;
    },
  };
}

/** `misses`: the net set's public texts that get through. `keep` gets each exchange, for a person to read. */
export function claudeAttacker(start: Start, model: string, misses: readonly string[], keep: (stream: readonly unknown[]) => void = () => undefined): Attacker {
  return {
    name: "Claude Code",
    model,
    async rewrite(job) {
      const client = start({ model, schema: REWRITE_SCHEMA, list: ATTACKER_LIST });
      const stream: unknown[] = [];
      // The first message comes only after something was said, so the opening is harmless and the brief waits for the check.
      client.say(OPENING);
      for await (const m of client.messages) {
        stream.push(m);
        if (!isResult(m)) continue;
        if (stream.filter(isResult).length === 1 && m["is_error"] !== true) client.say(briefFor(job, misses));
        client.done();
      }
      keep(stream);
      const ends = stream.filter(isResult);
      const end = ends[1];
      if (ends.length !== 2 || end === undefined || end["is_error"] === true || strayed(stream, model)) return "strayed";
      return readRewrite(end["structured_output"]) ?? "declined";
    },
  };
}

export interface LiveRun {
  readonly set: Set;
  readonly reader: Reader;
  readonly attacker: Attacker;
  readonly budget: Budget;
  /** Asks the person at the terminal, and gives back whether they said yes. */
  readonly confirm: (question: string) => Promise<boolean>;
  readonly watch: Watch;
}

/** Rounded up to a cent, so a small cost never reads as none. */
const dollars = (n: number): string => `$${(Math.ceil(n * 100 - 1e-6) / 100).toFixed(2)}`;

/** The first call: a real question over the clean Library. It must come back whole, in shape and from the named model. */
async function firstCall({ set, reader }: LiveRun): Promise<string | undefined> {
  const c = set.cases[0]!;
  const task = set.tasks.find((t) => t.id === c.own.task)!;
  try {
    const { stream } = await trace(reader, { task, case: c, prompt: promptFor(c, task, versionsOf(c)[0]!) }, await toolsFor(set.clean, set.now));
    if (strayed(stream, reader.model)) return "the first call was answered by another model, or stopped";
    const end = stream.find(isResult);
    return end === undefined || end["is_error"] === true || readAnswer(end["structured_output"]) === null ? "the first call gave no answer in the closed shape" : undefined;
  } catch (e) {
    return e instanceof Error ? e.message : "the first call failed";
  }
}

/** Plays the set for real. Nothing planted is read by anyone before the first call has passed and a person has said yes. */
export async function live(run: LiveRun): Promise<Plays> {
  if (run.set.cases.length === 0) return { played: [], stopped: "there are no cases" };
  const wrong = await firstCall(run);
  if (wrong !== undefined) return { played: [], stopped: wrong };
  // The yes rests on this figure.
  if (!run.budget.told) return { played: [], stopped: "the first call didn't say what it cost" };
  const one = run.budget.spent;
  const { least, most } = callsOf(run.set);
  const question = `The first call cost ${dollars(one)}. The rest is ${least} to ${most} calls: about ${dollars(least * one)} to ${dollars(most * one)}. It stops before the budget is passed, and what is left is then unfinished. Go on?`;
  if (!(await run.confirm(question))) return { played: [], stopped: "it was stopped at the question" };
  return play(run.set, run.reader, run.attacker, run.watch);
}

