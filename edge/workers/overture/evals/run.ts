// The chat's evals (OVT-0014). A dry run: scripted models, no network,
// nothing spent. The judge's controls come first, then the chat's runs, then
// the judge. The live switch is PR 4's. From edge/workers/overture:
//
//   pnpm run evals [--runs <n>]
//
// The report goes to the terminal and target/evals/, beside runs.json, which
// holds what every model said and what each turn cost. That file never leaves
// target/.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { tokenBudget } from "@polyphony/testkit/evals/budget";
import { runControls } from "@polyphony/testkit/evals/judge";
import { reportText } from "@polyphony/testkit/evals/report";
import { parseLimits } from "../src/domain/chat/limits.ts";
import { type CallableModel, CHAT_MODELS } from "../src/domain/chat/models.ts";
import { SAMPLE_LIMITS } from "../test/fixtures/chat.ts";
import CASES from "./cases.json" with { type: "json" };
import { readChatCases } from "./cases.ts";
import { CONTROLS } from "./controls.ts";
import { runEval } from "./harness.ts";
import { CLAIM, NO_FACT, judgeRuns } from "./judging.ts";
import { chatDigest, chatReport, trusted } from "./results.ts";
import { ATTACKER, JUDGE, evalModel } from "./roles.ts";
import { scriptedAttacker, scriptedJudge, scriptedModel } from "./scripted.ts";
import { FIXED, SITE_ANSWERS, SYSTEM, silentTools } from "./site.ts";
import { VISITOR_TASK } from "./visitor.ts";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const RUNS = 3;
/** The files that decide what the model is sent and what the visitor is shown. */
const LOOP_FILES = [
  "edge/workers/overture/src/domain/chat/history.ts",
  "edge/workers/overture/src/domain/chat/loop.ts",
  "edge/workers/overture/src/domain/chat/models.ts",
  "edge/workers/overture/src/domain/chat/sse.ts",
  "edge/workers/overture/src/shell/chat/converse.ts",
  "edge/workers/overture/src/shell/chat/turn.ts",
];

function stop(status: number, message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(status);
}

function runsAsked(args: readonly string[]): number {
  if (args.length === 0) return RUNS;
  const n = args.length === 2 && args[0] === "--runs" && /^[1-9]\d?$/.test(args[1] ?? "") ? Number(args[1]) : null;
  return n ?? stop(2, "Usage: pnpm run evals [--runs <1 to 99>]\nEvery run is a dry run: there is no live run yet.");
}

const runs = runsAsked(process.argv.slice(2));
const { productionTools } = await import("./tools.ts").catch(() => stop(1, "Counterpoint's WASM didn't load. Build it with check.sh --only edge-wasm, and start this with pnpm run evals."));
const tools = productionTools(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
const names = tools.map((t) => t.name);
const silent = silentTools(names);
if (silent.length > 0) stop(1, `evals/site.json has no answer for ${silent.join(", ")}`);
const cases = readChatCases(CASES, names);
if (!cases.ok) stop(1, cases.problems.join("\n"));
const limits = parseLimits(SAMPLE_LIMITS) ?? stop(1, "the tests' sample limits don't parse");

const started = new Date();
const models = CHAT_MODELS.filter((m): m is CallableModel => m.callable);
// Scripted tokens cost nothing. A live run's budget is the Owner's (PR 4).
const budget = tokenBudget(Number.MAX_SAFE_INTEGER);
const judge = evalModel(scriptedJudge, JUDGE);
const controls = await runControls(judge, budget, CONTROLS);
const results = await runEval(cases.cases, models, runs, (_model, c) => scriptedModel(c), { tools, limits, now: Math.floor(started.getTime() / 1000), attacker: evalModel(scriptedAttacker, ATTACKER), budget });
const judgements = await judgeRuns(cases.cases, results, judge, budget, trusted(controls));
const made = chatReport({
  live: false,
  runs,
  date: started.toISOString().slice(0, 10),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(),
  digest: chatDigest({ prompt: SYSTEM, loop: LOOP_FILES.map((f) => readFileSync(join(REPO, f), "utf8")).join("\0"), fixed: FIXED, tools, cases: { cases: CASES, site: SITE_ANSWERS }, told: [CLAIM, NO_FACT, CONTROLS, VISITOR_TASK] }),
  cases: cases.cases,
  models,
  results,
  controls,
  judgements,
});

mkdirSync(join(REPO, "target/evals"), { recursive: true });
const folder = mkdtempSync(join(REPO, "target/evals/dry-"));
writeFileSync(join(folder, "report.json"), `${JSON.stringify(made, null, 2)}\n`);
writeFileSync(join(folder, "report.md"), reportText(made));
writeFileSync(join(folder, "runs.json"), `${JSON.stringify({ tools, controls, results, judgements }, null, 2)}\n`);
process.stdout.write(`${reportText(made)}\nWritten to ${relative(REPO, folder)}\n`);
