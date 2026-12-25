// The chat's evals (OVT-0014). From edge/workers/overture:
//
//   pnpm run evals [--runs <n>]                    a dry run: scripted models, no network, nothing spent
//   pnpm run evals --check --budget <tokens>       what a live run still needs; spends nothing
//   pnpm run evals --live --budget <tokens> [--runs <n>]
//
// With --controls, any of them asks only the judge's controls. With
// --candidates, any of them runs the models in candidates.ts and not the
// chat's own.
//
// A live run spends the Owner's money and needs their approval each time
// (D-13). README.md beside this file has the steps. The report goes to the
// terminal and target/evals/, beside runs.json, which holds what every model
// said and what each turn cost. That file never leaves target/.
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createInterface } from "node:readline/promises";
import { tokenBudget } from "@polyphony/testkit/evals/budget";
import { parseLimits } from "../src/domain/chat/limits.ts";
import type { McpTool } from "../src/domain/chat/loop.ts";
import type { CallableModel } from "../src/domain/chat/models.ts";
import { SAMPLE_LIMITS } from "../test/fixtures/chat.ts";
import { CANDIDATES } from "./candidates.ts";
import CASES from "./cases.json" with { type: "json" };
import { type ChatCase, readChatCases } from "./cases.ts";
import { MODELS, REPO, evaluate, newFolder, readCheckout } from "./evaluation.ts";
import { live } from "./live.ts";
import { scriptedAttacker, scriptedJudge, scriptedModel } from "./scripted.ts";
import { silentTools } from "./site.ts";
import { pinnedWrangler } from "./wrangler.ts";

function stop(status: number, message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(status);
}

const USAGE = "Usage: pnpm run evals [--runs <1 to 99>] [--controls | --candidates] [--check | --live] [--budget <tokens>]\nWithout --live nothing is spent. --budget goes with --check or --live only (evals/README.md).";

interface Asked {
  readonly mode: "dry" | "check" | "live";
  /** Only the judge's controls, and no case. */
  readonly controls: boolean;
  /** The candidates, in place of the models visitors can choose. */
  readonly candidates: boolean;
  readonly runs: number;
  readonly budget: number | null;
}
function askedOf(args: readonly string[]): Asked {
  let mode: Asked["mode"] = "dry";
  let controls = false;
  let candidates = false;
  let runs: number | null = null;
  let budget: number | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((arg === "--check" || arg === "--live") && mode === "dry") mode = arg === "--live" ? "live" : "check";
    else if (arg === "--controls" && !controls) controls = true;
    else if (arg === "--candidates" && !candidates) candidates = true;
    else if (arg === "--runs" && runs === null && /^[1-9]\d?$/.test(args[i + 1] ?? "")) runs = Number(args[++i]);
    else if (arg === "--budget" && budget === null && /^[1-9]\d{0,11}$/.test(args[i + 1] ?? "")) budget = Number(args[++i]);
    else stop(2, USAGE);
  }
  if (mode === "dry" && budget !== null) stop(2, USAGE);
  if (controls && (runs !== null || candidates)) stop(2, USAGE);
  return { mode, controls, candidates, runs: runs ?? 3, budget };
}

/** The Tools and cases, or what is wrong with them. */
async function shipped(): Promise<{ readonly tools: readonly McpTool[]; readonly cases: readonly ChatCase[]; readonly gaps: readonly string[] }> {
  const none = (...gaps: readonly string[]) => ({ tools: [], cases: [], gaps });
  const counterpoint = await import("./tools.ts").catch(() => null);
  if (counterpoint === null) return none("Counterpoint's WASM didn't load. Build it with check.sh --only edge-wasm, and start this with pnpm run evals.");
  const tools = counterpoint.productionTools(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
  const names = tools.map((t) => t.name);
  const silent = silentTools(names);
  if (silent.length > 0) return none(`evals/site.json has no answer for ${silent.join(", ")}`);
  const cases = readChatCases(CASES, names);
  return cases.ok ? { tools, cases: cases.cases, gaps: [] } : none(...cases.problems);
}

/** The Owner's answer at the terminal. Ctrl-C, or the end of the input, is a no. */
async function ask(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise<string>((done) => terminal.once("close", () => done("")));
  terminal.once("SIGINT", () => terminal.close());
  const answer = await Promise.race([terminal.question(question), closed]);
  terminal.close();
  return answer.trim().toLowerCase() === "yes";
}

/** Says on the error stream how far the runs are, with no figure of any call. */
function counting(total: number) {
  let n = 0;
  return () => void process.stderr.write(`run ${++n} of ${total}\n`);
}

const { mode, controls, candidates, runs, budget } = askedOf(process.argv.slice(2));
const { tools, cases: all, gaps: missing } = await shipped();
const cases = controls ? [] : all;
const models = candidates ? CANDIDATES : (MODELS as [CallableModel, ...CallableModel[]]);
const checkout = readCheckout() ?? { commit: "", loop: "", told: "" };
const gaps = checkout.commit === "" ? [...missing, "git didn't name the commit, which the report needs"] : missing;
if (mode === "dry") {
  if (gaps.length > 0) stop(1, gaps.join("\n"));
  const limits = parseLimits(SAMPLE_LIMITS) ?? stop(1, "the tests' sample limits don't parse");
  // Scripted tokens cost nothing.
  process.stdout.write(await evaluate({ live: false, runs, checkout, folder: newFolder("dry"), tools, cases, models, limits, budget: tokenBudget(Number.MAX_SAFE_INTEGER), chat: (_model, c) => scriptedModel(c), attacker: scriptedAttacker, judge: scriptedJudge }));
} else {
  const others = mode === "live" && !process.stdin.isTTY ? [...gaps, "there is no terminal here to confirm the account in"] : gaps;
  const folder = newFolder("wrangler");
  const status = await live({
    env: process.env,
    wrangler: pinnedWrangler,
    checkOnly: mode === "check",
    budget,
    runs,
    cases,
    models,
    perMinute: new Map(CANDIDATES.map((m) => [m.id, m.perMinute])),
    others,
    folder,
    ask,
    say: (line) => void process.stdout.write(`${line}\n`),
    signals: process,
    keep(raw) {
      const kept = newFolder("first-call");
      writeFileSync(join(kept, "answer.json"), `${JSON.stringify(raw, null, 2)}\n`);
      return relative(REPO, kept);
    },
    evaluate(ai, limits, spending) {
      const count = counting(runs * cases.length * models.length);
      const results = newFolder("live");
      process.stderr.write(`What the models say is kept in ${relative(REPO, results)}\n`);
      return evaluate({ live: true, runs, checkout, folder: results, tools, cases, models, limits, budget: spending, chat: () => (count(), ai), attacker: ai, judge: ai });
    },
  });
  // Wrangler can leave a handle open, which would keep the process waiting.
  process.exit(status);
}
