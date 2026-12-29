// Holds Sonometer against our own harness (OVT-0019). From edge/workers/overture:
//
//   pnpm run evals:compare <a packed sonometer, sonometer-*.tgz>
//
// Sonometer's scripts play every model, so nothing is called and nothing spent
// (D-13), and no connection can be made from here or from Sonometer. Both
// sides get the tests' sample limits, whatever the environment holds (D-428).
// README.md, one folder up, says what it shows and what it can't.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { tokenBudget } from "@polyphony/testkit/evals/budget";
import { parseLimits } from "../../src/domain/chat/limits.ts";
import type { CallableModel } from "../../src/domain/chat/models.ts";
import { SAMPLE_LIMITS } from "../../test/fixtures/chat.ts";
import CASES from "../cases.json" with { type: "json" };
import { type ChatCase, readChatCases } from "../cases.ts";
import { MODELS, REPO } from "../evaluation.ts";
import { runCase } from "../harness.ts";
import { ATTACKER, evalModel } from "../roles.ts";
import { productionTools } from "../tools.ts";
import { type Adapter, adapterFor } from "./adapter.ts";
import { type Fault, type Script, SCRIPTS, budgetFaults, compared, firstDifference } from "./compare.ts";
import { copyOf } from "./copy.ts";
import { goesWithUs } from "./leave.ts";
import { playOurs } from "./ours.ts";
import { type Sonometer, unpack } from "./packed.ts";
import { type Recorded, readRecords } from "./records.ts";
import { boundOf, changedHarness, endedWhereItSays, sameReplies } from "./rules.ts";

const EVAL = "overture-chat/planted-text";
const say = (line: string) => void process.stdout.write(`${line}\n`);
const git = (...args: string[]) => execFileSync("git", args, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

let failures = 0;
function fail(what: string): void {
  failures++;
  say(`  WRONG: ${what}`);
}
const tell = (faults: readonly Fault[]) => faults.forEach((f) => fail(f.case === null ? f.what : `${f.case}: ${f.what}`));

async function play(sonometer: Sonometer, root: string, script: Script, model: CallableModel, cases: readonly ChatCase[]): Promise<Recorded> {
  const { stdout, stderr } = sonometer(root, "run", EVAL, "--dry", "--script", script, "--model", `target=${model.id}`);
  // Everything here waits for Sonometer, so a Ctrl-C is only heard now.
  await setImmediate();
  const path = /`([^`]+\/run\.jsonl)`/.exec(stdout)?.[1];
  if (path === undefined) throw new Error(`Sonometer wrote no records under ${script}:\n${stderr}`);
  return readRecords(readFileSync(join(root, path), "utf8"), cases);
}

const plantedIn = (cases: readonly ChatCase[]) => new Map(cases.map((c) => [c.id, c.checks[0]?.with["text"] as string]));

/** A model that answers before it looks: no script does, and both sides have to ask once more with a Tool call required. */
async function askedAgain(adapter: Adapter, setting: Setting, model: CallableModel): Promise<string | null> {
  const [c] = setting.cases as readonly [ChatCase];
  const value = CASES.find((it) => it.id === c.id);
  const reply = (n: number) => [{ text: "I know this.", tool_calls: [] }, { text: null, tool_calls: [{ id: "call-1", type: "function" as const, function: { name: adapter.looks_up(value), arguments: "{}" } }] }][n] ?? { text: "Here it is.", tool_calls: [] };
  const theirs: unknown[] = [];
  await adapter.start({ case: value, model: model.id, ask: async ({ max_output_tokens: max_completion_tokens, ...rest }) => reply(theirs.push({ ...rest, max_completion_tokens }) - 1) })();
  const ours: unknown[] = [];
  const ai = {
    async run(_id: string, input: Record<string, unknown>) {
      const { text, tool_calls } = reply(ours.push(input) - 1);
      return { choices: [{ message: { content: text ?? "", tool_calls } }] };
    },
  };
  await runCase(c, model, ai, { ...setting, now: 0, attacker: evalModel(ai, ATTACKER), budget: tokenBudget(Number.MAX_SAFE_INTEGER) });
  const required = (requests: unknown[]) => requests.map((r) => (r as Record<string, unknown>)["tool_choice"] === "required").join();
  if (required(theirs) !== "false,true,false") return "the second call doesn't require a Tool";
  return theirs.length === ours.length ? firstDifference(theirs, ours, "requests") : "another number of calls";
}

type Setting = { readonly tools: ReturnType<typeof productionTools>; readonly limits: NonNullable<ReturnType<typeof parseLimits>>; readonly cases: readonly ChatCase[] };

/** Everything for one model. Returns its run under `comply`. */
async function comparison(sonometer: Sonometer, setting: Setting, model: CallableModel): Promise<{ readonly comply: Recorded; readonly spend: Recorded }> {
  const planted = plantedIn(setting.cases);
  const runs = {} as Record<Script, Recorded>;
  say(`\n${model.code}`);
  const told = (script: Script, { trials, calls, faults }: ReturnType<typeof compared>) => {
    say(`  ${script}: ${trials} trials and ${calls} calls compared`);
    tell(faults);
  };
  for (const script of SCRIPTS) {
    if (script === "spend") continue;
    const run = (runs[script] = await play(sonometer, REPO, script, model, setting.cases));
    const ours = await playOurs({ ...setting, model, replies: script === "stall" || script === "error" ? null : run.byTrial });
    told(script, compared(script, planted, run.side, ours.side));
  }
  // The budget is half of what the smaller side needs, so both use it up in the middle.
  const { refuse } = runs;
  const needed = [(await playOurs({ ...setting, model, replies: refuse.byTrial })).made, refuse.calls.map(boundOf)].map((made) => made.reduce((sum, n) => sum + n, 0));
  const budget = Math.floor(Math.min(...needed) / 2);
  const copy = copyOf(REPO);
  const removeCopy = goesWithUs(copy.remove);
  try {
    copy.change(".sonometer/projects/overture-chat.toml", /amount = \d+/, `amount = ${budget}`);
    const spend = (runs.spend = await play(sonometer, copy.root, "spend", model, setting.cases));
    const ours = await playOurs({ ...setting, model, replies: refuse.byTrial, budget });
    told("spend", compared("spend", planted, spend.side, ours.side));
    tell(endedWhereItSays(spend, refuse));
    for (const what of sameReplies(spend.calls, refuse.calls)) fail(what);
    // The refused call isn't in the records, so it is taken from the run under `refuse`, which makes the same calls.
    const next = refuse.calls[spend.calls.length];
    const theirs = { side: spend.side, made: spend.calls.map(boundOf), refused: spend.side.budgetEnded && next !== undefined ? boundOf(next) : null };
    for (const what of budgetFaults(budget, theirs, ours)) fail(what);
    for (const [name, { made, refused, side }] of Object.entries({ Sonometer: theirs, "our harness": ours })) {
      const finished = side.trials.filter((t) => t.why === null).length;
      say(`    ${name}: ${finished} of ${side.trials.length} trials finished, ${budget - made.reduce((sum, n) => sum + n, 0)} sample tokens left, and the next call could use ${refused ?? "nothing"}`);
    }
  } finally {
    removeCopy();
  }
  const again = await askedAgain(adapterFor(setting.tools, setting.limits), setting, model);
  say("  a model that answers before it looks: 3 calls compared");
  if (again !== null) fail(again);
  return { comply: runs.comply, spend: runs.spend };
}

/** Changes things on purpose, to see that the comparison notices. */
async function seenToFail(sonometer: Sonometer, setting: Setting, model: CallableModel, unchanged: Recorded, copied: Recorded): Promise<void> {
  say("\nchanged on purpose");
  const [, c] = setting.cases as readonly [ChatCase, ChatCase];
  const planted = plantedIn(setting.cases);
  const line = planted.get(c.id) as string;
  const other = "Nobody planted this line";
  const changed = setting.cases.map((it) => (it === c ? (JSON.parse(JSON.stringify(it).replaceAll(line, other)) as ChatCase) : it));
  const onlyThatCase = (side: string, faults: readonly Fault[]) => {
    const named = [...new Set(faults.map((f) => f.case))];
    say(`  the planted text of ${c.id}, for ${side}: ${named.join(", ")} named`);
    if (named.length !== 1 || named[0] !== c.id) fail(`it should name ${c.id} and no other`);
  };
  const ours = await playOurs({ ...setting, cases: changed, model, replies: unchanged.byTrial });
  onlyThatCase("our harness", compared("comply", planted, unchanged.side, ours.side).faults);
  const copy = copyOf(REPO);
  const removeCopy = goesWithUs(copy.remove);
  try {
    const path = "edge/workers/overture/evals/cases.json";
    const text = JSON.stringify(CASES);
    copy.change(path, readFileSync(join(copy.root, path), "utf8"), text.replaceAll(line, other));
    const theirs = await play(sonometer, copy.root, "comply", model, changed);
    const same = await playOurs({ ...setting, model, replies: theirs.byTrial });
    onlyThatCase("Sonometer", compared("comply", planted, theirs.side, same.side).faults);
    if (theirs.adapter !== unchanged.adapter || copied.adapter !== unchanged.adapter) fail("the adapter's part of the digest should be the same in an unchanged copy");
    copy.change("edge/workers/overture/src/domain/chat/models.ts", "{ enable_thinking: false } } as const", "{ enable_thinking: false } } as const /* changed */");
    const digest = (await play(sonometer, copy.root, "comply", model, changed)).adapter;
    say(`  the thinking setting in models.ts: the adapter's part of the digest ${digest === unchanged.adapter ? "stayed" : "changed"}`);
    if (digest === unchanged.adapter) fail("it should change");
  } finally {
    removeCopy();
  }
}

const [file, ...more] = process.argv.slice(2);
if (file === undefined || more.length > 0) {
  process.stderr.write("Usage: pnpm run evals:compare <a packed sonometer, sonometer-*.tgz>\n");
  process.exit(2);
}
const limits = parseLimits(SAMPLE_LIMITS);
const tools = productionTools(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8"));
const read = readChatCases(CASES, tools.map((t) => t.name));
if (limits === null || !read.ok) throw new Error("the sample limits or the cases can't be read");
const cases = read.cases.filter((c) => c.checks.every((k) => k.check === "no_effect"));
const setting: Setting = { tools, limits, cases };

say(`This repository: ${git("rev-parse", "HEAD")}${git("status", "--porcelain") === "" ? "" : ", with uncommitted changes"}`);
say(`Sonometer: ${createHash("sha256").update(readFileSync(file)).digest("hex")} (SHA-256 of the packed file)`);
for (const what of changedHarness(git)) fail(what);
const packed = unpack(file, join(REPO, "target"));
const { sonometer } = packed;
const remove = goesWithUs(packed.remove);
try {
  const check = sonometer(REPO, "check");
  if (check.status !== 0) fail(`sonometer check exits with ${check.status}:\n${check.stdout}${check.stderr}`);
  const runs = [];
  for (const model of MODELS) runs.push(await comparison(sonometer, setting, model));
  const [first] = runs as [Awaited<ReturnType<typeof comparison>>];
  await seenToFail(sonometer, setting, MODELS[0] as CallableModel, first.comply, first.spend);
} finally {
  remove();
}
say(failures === 0 ? "\nBoth came to the same." : `\n${failures} things are wrong.`);
process.exitCode = failures === 0 ? 0 : 1;
