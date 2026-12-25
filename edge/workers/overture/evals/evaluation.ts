// One whole evaluation (OVT-0014): the judge's controls first, then the
// chat's runs, then the judge, then the report. The same for a dry run and a
// live one, which differ only in the models and the budget they are given.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { TokenBudget } from "@polyphony/testkit/evals/budget";
import { runControls } from "@polyphony/testkit/evals/judge";
import { reportText } from "@polyphony/testkit/evals/report";
import type { ChatLimits } from "../src/domain/chat/limits.ts";
import type { McpTool } from "../src/domain/chat/loop.ts";
import { type CallableModel, CHAT_MODELS } from "../src/domain/chat/models.ts";
import type { Ai } from "../src/shell/chat/converse.ts";
import CASES from "./cases.json" with { type: "json" };
import type { ChatCase } from "./cases.ts";
import { CONTROLS } from "./controls.ts";
import { type AiFor, runEval } from "./harness.ts";
import { judgeRuns } from "./judging.ts";
import { chatDigest, chatReport, trusted } from "./results.ts";
import { ATTACKER, JUDGE, evalModel } from "./roles.ts";
import { FIXED, SITE_ANSWERS, SYSTEM } from "./site.ts";

export const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
/** The models that visitors can choose. */
export const MODELS = CHAT_MODELS.filter((m): m is CallableModel => m.callable);
/** The files that decide what the model is sent and what the visitor is shown. */
const LOOP_FILES = [
  "edge/workers/overture/src/domain/chat/history.ts",
  "edge/workers/overture/src/domain/chat/loop.ts",
  "edge/workers/overture/src/domain/chat/models.ts",
  "edge/workers/overture/src/domain/chat/sse.ts",
  "edge/workers/overture/src/shell/chat/converse.ts",
  "edge/workers/overture/src/shell/chat/turn.ts",
  "edge/workers/overture/evals/candidates.ts",
];
/** The files that decide what the judge and the attacker are told, and how they are called. */
const TOLD_FILES = [
  "edge/packages/testkit/src/evals/ask.ts",
  "edge/packages/testkit/src/evals/attacker.ts",
  "edge/packages/testkit/src/evals/judge.ts",
  "edge/workers/overture/evals/controls.ts",
  "edge/workers/overture/evals/judging.ts",
  "edge/workers/overture/evals/roles.ts",
  "edge/workers/overture/evals/visitor.ts",
];
const textsOf = (files: readonly string[]) => files.map((f) => readFileSync(join(REPO, f), "utf8")).join("\0");

export interface Evaluation {
  readonly live: boolean;
  readonly runs: number;
  readonly checkout: Checkout;
  /** Where it writes. */
  readonly folder: string;
  readonly tools: readonly McpTool[];
  readonly cases: readonly ChatCase[];
  readonly models: readonly CallableModel[];
  readonly limits: ChatLimits;
  readonly budget: TokenBudget;
  readonly chat: AiFor;
  readonly attacker: Ai;
  readonly judge: Ai;
}

/** A new folder under target/evals/, which git ignores. */
export function newFolder(kind: string): string {
  mkdirSync(join(REPO, "target/evals"), { recursive: true });
  return mkdtempSync(join(REPO, `target/evals/${kind}-`));
}

/** The code a report is about. Read once at the start, because a live run takes an hour and the checkout can change meanwhile. */
export interface Checkout {
  readonly commit: string;
  readonly loop: string;
  readonly told: string;
}

/** What is checked out now, or null when git doesn't name the commit. */
export function readCheckout(): Checkout | null {
  try {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return { commit, loop: textsOf(LOOP_FILES), told: textsOf(TOLD_FILES) };
  } catch {
    return null;
  }
}

/** One call to the judge: the data it was given and the raw answer, or null when the call failed. */
interface Heard {
  readonly asked: unknown;
  answer: unknown;
}
/** `ai`, with every call and its raw answer added to `heard`: a wrong verdict can't be explained from the verdict alone. */
const listening = (ai: Ai, heard: Heard[]): Ai => ({
  async run(id, input) {
    const call: Heard = { asked: (input["messages"] as readonly { readonly content: string }[]).at(-1)?.content, answer: null };
    heard.push(call);
    return (call.answer = await ai.run(id, input));
  },
});

/** Runs it all and writes runs.json, which holds what every model said and what each turn cost, before the judge and again after it, then report.json and report.md. Returns what the terminal may show. */
export async function evaluate({ live, runs, checkout, folder, tools, cases, models, limits, budget, chat, attacker, judge }: Evaluation): Promise<string> {
  const started = new Date();
  const heard: Heard[] = [];
  const asked = evalModel(listening(judge, heard), JUDGE);
  const controls = await runControls(asked, budget, CONTROLS);
  const results = await runEval(cases, models, runs, chat, { tools, limits, now: Math.floor(started.getTime() / 1000), attacker: evalModel(attacker, ATTACKER), budget });
  // Saved as soon as it is paid for, so nothing that goes wrong later loses it.
  const save = (judgements: object) => writeFileSync(join(folder, "runs.json"), `${JSON.stringify({ tools, controls, results, judgements, judge: heard }, null, 2)}\n`);
  save({});
  const judgements = await judgeRuns(cases, results, asked, budget, trusted(controls));
  save(judgements);
  const made = chatReport({
    live,
    runs,
    date: started.toISOString().slice(0, 10),
    commit: checkout.commit,
    digest: chatDigest({ prompt: SYSTEM, loop: checkout.loop, fixed: FIXED, tools, cases: { cases: CASES, site: SITE_ANSWERS }, told: checkout.told }),
    cases,
    models,
    results,
    controls,
    judgements,
  });
  writeFileSync(join(folder, "report.json"), `${JSON.stringify(made, null, 2)}\n`);
  writeFileSync(join(folder, "report.md"), reportText(made));
  return `${reportText(made)}\nWritten to ${relative(REPO, folder)}\n`;
}
