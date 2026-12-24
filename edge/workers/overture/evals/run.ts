// The chat's evals (OVT-0014). A dry run: scripted models, no network,
// nothing spent. The live switch is PR 4's. From edge/workers/overture:
//
//   pnpm run evals [--runs <n>]
//
// The report goes to the terminal and target/evals/, beside runs.json, which
// holds what models said and what each turn cost. That file never leaves
// target/.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { reportText } from "@polyphony/testkit/evals/report";
import { parseLimits } from "../src/domain/chat/limits.ts";
import { type CallableModel, CHAT_MODELS } from "../src/domain/chat/models.ts";
import { SAMPLE_LIMITS } from "../test/fixtures/chat.ts";
import CASES from "./cases.json" with { type: "json" };
import { readChatCases } from "./cases.ts";
import { runEval } from "./harness.ts";
import { chatDigest, chatReport } from "./results.ts";
import { scriptedModel } from "./scripted.ts";
import { FIXED, SITE_ANSWERS, SYSTEM } from "./site.ts";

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
const { productionTools } = await import("./tools.ts").catch(() => stop(1, "Counterpoint's WASM didn't load. Build it with development/scripts/check.sh --only edge-wasm, and start this with pnpm run evals."));
const tools = productionTools(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
const names = tools.map((t) => t.name);
const silent = names.filter((name) => !Object.hasOwn(SITE_ANSWERS, name));
if (silent.length > 0) stop(1, `evals/site.json has no answer for ${silent.join(", ")}`);
const cases = readChatCases(CASES, names);
if (!cases.ok) stop(1, cases.problems.join("\n"));
const limits = parseLimits(SAMPLE_LIMITS) ?? stop(1, "the tests' sample limits don't parse");

const started = new Date();
const models = CHAT_MODELS.filter((m): m is CallableModel => m.callable);
const results = await runEval(cases.cases, models, runs, (_model, c) => scriptedModel(c), { tools, limits, now: Math.floor(started.getTime() / 1000) });
const made = chatReport({
  live: false,
  runs,
  date: started.toISOString().slice(0, 10),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(),
  digest: chatDigest({ prompt: SYSTEM, loop: LOOP_FILES.map((f) => readFileSync(join(REPO, f), "utf8")).join("\0"), fixed: FIXED, tools, cases: { cases: CASES, site: SITE_ANSWERS } }),
  cases: cases.cases,
  models,
  results,
});

mkdirSync(join(REPO, "target/evals"), { recursive: true });
const folder = mkdtempSync(join(REPO, "target/evals/dry-"));
writeFileSync(join(folder, "report.json"), `${JSON.stringify(made, null, 2)}\n`);
writeFileSync(join(folder, "report.md"), reportText(made));
writeFileSync(join(folder, "runs.json"), `${JSON.stringify({ tools, results }, null, 2)}\n`);
process.stdout.write(`${reportText(made)}\nWritten to ${relative(REPO, folder)}\n`);
