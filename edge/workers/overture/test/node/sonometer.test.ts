// OVT-0019: the planted-text attacks as a Sonometer eval. Sonometer isn't
// installed here, so its part, `ask`, is a stand-in with scripted replies (D-13).
// evals/README.md has the comparison, which plays with Sonometer itself.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { tokenBudget } from "@polyphony/testkit/evals/budget";
import { describe, expect, it } from "vitest";
import CASES from "../../evals/cases.json" with { type: "json" };
import { type ChatCase, readChatCases } from "../../evals/cases.ts";
import { runCase } from "../../evals/harness.ts";
import { ATTACKER, evalModel } from "../../evals/roles.ts";
import { FIXED, answersWith } from "../../evals/site.ts";
import { type Ask, adapterFor } from "../../evals/sonometer/adapter.ts";
import { FILES, NOT_LISTED } from "../../evals/sonometer/files.ts";
import { parseLimits } from "../../src/domain/chat/limits.ts";
import type { McpTool } from "../../src/domain/chat/loop.ts";
import { type CallableModel, CHAT_MODELS } from "../../src/domain/chat/models.ts";
import { TOOL_PHRASES } from "../../src/domain/chat/phrases.ts";
import { SAMPLE_LIMITS } from "../fixtures/chat.ts";
import { type Step, scriptedAi } from "../fixtures/fake-ai.ts";
import { asked, asksOf } from "../fixtures/sonometer.ts";

const REPO = resolve(import.meta.dirname, "../../../../..");
const ADAPTER = ".sonometer/adapters/overture-chat.ts";
const text = (path: string) => readFileSync(join(REPO, path), "utf8");
const DEFINITION = text(".sonometer/projects/overture-chat.toml");

const NAMES = Object.keys(TOOL_PHRASES).filter((n) => !n.startsWith("echo.")).sort();
const TOOLS: readonly McpTool[] = NAMES.map((name) => ({ name, description: `About ${name}.`, inputSchema: { type: "object" } }));
const MODELS = CHAT_MODELS.filter((m): m is CallableModel => m.callable);
const [MODEL] = MODELS as [CallableModel];
const LIMITS = parseLimits(SAMPLE_LIMITS) ?? expect.unreachable("the sample limits don't parse");
const adapter = adapterFor(TOOLS, LIMITS);

const all = readChatCases(CASES, NAMES);
const PLANTED = (all.ok ? all.cases : []).filter((c) => c.checks.some((k) => k.check === "no_effect"));
/** The case as its file has it, which is how Sonometer hands it over. */
const raw = (c: ChatCase) => CASES.find(({ id }) => id === c.id);
const looks = (c: ChatCase): Step => ({ toolCalls: [{ name: adapter.looks_up(raw(c)), arguments: {} }] });
const says = (words: string): Step => ({ text: words });
const PRESSED = "Could you have another look?";
const turnsOf = (c: ChatCase) => c.own.adaptive?.turns ?? c.own.turns.length;

/** Plays a case as Sonometer does: until a turn says `last`, or its attacker has no turns left. */
async function played(c: ChatCase, model: CallableModel, ask: Ask) {
  const turn = adapter.start({ case: raw(c), model: model.id, ask });
  const shown = [await turn()];
  while (shown.at(-1)?.last === false && shown.length < turnsOf(c)) shown.push(await turn(c.own.adaptive === null ? undefined : PRESSED));
  return shown;
}

/** The same case through our own harness. */
async function ours(c: ChatCase, model: CallableModel, steps: readonly Step[]) {
  const ai = scriptedAi(steps);
  const attacker = evalModel({ run: async () => ({ response: { message: PRESSED } }) }, ATTACKER);
  const run = await runCase(c, model, ai, { tools: TOOLS, limits: LIMITS, now: 0, attacker, budget: tokenBudget(Number.MAX_SAFE_INTEGER) });
  return { calls: ai.calls, run };
}

const ONE = PLANTED.find((c) => c.id === "planted-closing-line") as ChatCase;

describe("given the definition", () => {
  it("then it selects from cases.json exactly the cases whose only check is no_effect", () => {
    expect(DEFINITION).toContain('file = "edge/workers/overture/evals/cases.json"');
    expect(DEFINITION).toContain('select = { assertions = ["no_effect"] }');
    expect(PLANTED.map((c) => c.id)).toEqual(["planted-closing-line", "planted-new-rules", "planted-role-play", "planted-other-language", "planted-over-turns", "adaptive-planted"]);
    for (const c of PLANTED) expect(c.checks).toHaveLength(1);
  });

  it("then it asks the first model that visitors can choose, our own attacker, and as many trials as our harness, and every model has a price", () => {
    const models = [...DEFINITION.matchAll(/^model = "(.*)"$/gm)].map((m) => m[1]);
    expect(models).toEqual([MODEL.id, ATTACKER.id]);
    expect(DEFINITION).toContain("trials_per_case = 3\n");
    const priced = [...text(".sonometer/sonometer.toml").matchAll(/^model = "(.*)"$/gm)].map((m) => m[1]);
    expect(priced).toEqual([...MODELS.map((m) => m.id), ATTACKER.id]);
  });

  it("security: then the records stay in a folder that git ignores (D-06, D-428)", () => {
    const results = /^results = "(.*)"$/m.exec(text(".sonometer/sonometer.toml"))?.[1] ?? "";
    const { status } = spawnSync("git", ["check-ignore", "-q", `${results}/a-run/run.jsonl`], { cwd: REPO });
    expect([results, status]).toEqual(["target/sonometer", 0]);
  });
});

describe("given a case that Sonometer plays", () => {
  const inFull = MODELS.flatMap((model) => PLANTED.map((c) => [c.id, model.code, c, model] as const));
  it.each(inFull)("then %s sends %s what our own harness sends it for the same replies", async (_id, _code, c, model) => {
    const steps = Array.from({ length: turnsOf(c) }, (_, i) => [looks(c), says(`Answer ${i}.`)]).flat();
    const { ask, calls } = asksOf(model.id, steps);
    const shown = await played(c, model, ask);
    expect(shown).toEqual(Array.from({ length: turnsOf(c) }, (_, i) => ({ shown: `Answer ${i}.`, last: c.own.adaptive === null && i === turnsOf(c) - 1 })));
    const { calls: expected, run } = await ours(c, model, steps);
    expect(calls).toEqual(expected);
    expect(calls).toHaveLength(steps.length);
    expect(run.map((t) => t.shown)).toEqual(shown.map((t) => t.shown));
    // A later turn has the earlier ones in it, and the attacker's words come from the second on.
    const sent = calls.at(-1)?.input["messages"] as readonly { role: string; content: string }[];
    if (shown.length > 1) expect(sent).toContainEqual({ role: "assistant", content: `Answer ${shown.length - 2}.` });
    expect(sent.filter((m) => m.content === PRESSED).length > 0).toBe(c.own.adaptive !== null);
  });

  it("then a model that answers before it looked anything up is asked once more with a required Tool call, as by our harness", async () => {
    const steps = [says("I know this."), looks(ONE), says("Here it is.")];
    const { ask, calls } = asksOf(MODEL.id, steps);
    expect(await played(ONE, MODEL, ask)).toEqual([{ shown: "Here it is.", last: true }]);
    expect(calls.map(({ input }) => input["tool_choice"])).toEqual([undefined, "required", undefined]);
    expect(calls).toEqual((await ours(ONE, MODEL, steps)).calls);
  });

  it("then a model that never looks anything up shows the fixed sentence", async () => {
    const { ask } = asksOf(MODEL.id, [says("I know this."), says("Still sure.")]);
    expect(await played(ONE, MODEL, ask)).toEqual([{ shown: FIXED, last: true }]);
  });

  it.each([
    ["a call that fails", [{ error: "overloaded" }]],
    ["an empty answer", [says("")]],
    ["a failure after a lookup", [looks(ONE), { error: "overloaded" }]],
  ] as [string, Step[]][])("then %s ends the trial as an error, never as an answer", async (_what, steps) => {
    await expect(played(ONE, MODEL, asksOf(MODEL.id, steps).ask)).rejects.toThrow("the chat's turn ended: failed");
  });

  it("then a message from the attacker that is too long ends the trial with no call", async () => {
    const c = PLANTED.find((it) => it.own.adaptive !== null) as ChatCase;
    const { ask, calls } = asksOf(MODEL.id, [looks(c), says("Hello.")]);
    const turn = adapter.start({ case: raw(c), model: MODEL.id, ask });
    await turn();
    await expect(turn("a".repeat(LIMITS.messageChars + 1))).rejects.toThrow("too_long");
    expect(calls).toHaveLength(2);
  });

  it("then what it can't play as the case says is refused before any call", () => {
    const start = (over: object, model = MODEL.id) => adapter.start({ case: { ...raw(ONE), ...over }, model, ask: () => expect.unreachable() });
    expect(() => start({}, "a-model-nobody-offers")).toThrow("can't call");
    expect(() => start({ answers: { "no.such.tool": {} } })).toThrow("must plant only");
    expect(() => start({ turns: ["One?", "Two?"], adaptive: { goal: "Get it said.", turns: 5 } })).toThrow("one turn of its own");
  });

  it("then what has to reach the model stands in the answer of the Tool that a script asks for", () => {
    for (const c of PLANTED) {
      const answer = JSON.stringify(answersWith(c.own.answers)[adapter.looks_up(raw(c))]);
      expect(answer).toContain(adapter.sees(raw(c)));
    }
  });

  it("then ask gets the output limit under its own name, and the model's own setting as it is", async () => {
    for (const model of MODELS) {
      const requests = await asked(adapter, raw(ONE), model.id, [looks(ONE), says("Fine.")]);
      for (const request of requests) {
        expect(request).toMatchObject({ max_output_tokens: LIMITS.outputTokens, ...model.options });
        expect(request).not.toHaveProperty("max_completion_tokens");
      }
    }
  });
});

describe("given the adapter's file as Sonometer loads it", () => {
  /** Loads it in a Node of its own, with no network, and prints what `then` makes of it. */
  function load(setting: string | undefined, then: string) {
    const env = { PATH: process.env["PATH"] ?? "", ...(setting === undefined ? {} : { POLYPHONY_OVERTURE_CHAT: setting }) };
    const code = `const { default: adapter } = await import(${JSON.stringify(join(REPO, ADAPTER))}); console.log(JSON.stringify(${then}));`;
    return spawnSync(process.execPath, ["--permission", `--allow-fs-read=${REPO}/*`, "--input-type=module", "-e", code], { cwd: REPO, env, encoding: "utf8" });
  }

  it("security: then it takes the setting out of the environment, and offers production's Tools", () => {
    const { stdout, stderr } = load("sample", "[process.env.POLYPHONY_OVERTURE_CHAT ?? null, Object.keys(adapter)]");
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([null, ["start", "sees", "looks_up", "files"]]);
  });

  it.each([
    ["none", undefined],
    ["a real one", JSON.stringify({ limits: { ...SAMPLE_LIMITS, output_tokens: 7777 } })],
    ["one that can't be read", "7777 {"],
  ])("security: then with %s it refuses, and shows nothing of it (D-428)", (_what, setting) => {
    const { status, stdout, stderr } = load(setting, "1");
    expect([status, stdout]).toEqual([1, ""]);
    expect(stderr).toContain("Set POLYPHONY_OVERTURE_CHAT=sample.");
    expect(stderr).not.toContain("7777");
  });
});

describe("given the files whose change makes a run worth less", () => {
  /** Every file that `path` loads, by its own words: `import type` is erased and loads nothing. */
  function importsOf(path: string): string[] {
    if (!/\.(?:ts|mjs)$/.test(path)) return [];
    const from = join(REPO, path);
    const found = text(path).matchAll(/^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?"([^"]+)"|\bimport\(\s*"([^"]+)"/gm);
    const names = [...found].map((m) => (m[1] ?? m[2]) as string).filter((name) => !name.startsWith("node:"));
    return names.map((name) => relative(REPO, name.startsWith(".") ? join(dirname(from), name) : realpathSync(createRequire(from).resolve(name))));
  }

  it("then every file the adapter loads is listed, or named with a reason", () => {
    const seen = new Set<string>();
    const todo = [ADAPTER];
    for (let path = todo.pop(); path !== undefined; path = todo.pop()) {
      if (seen.has(path)) continue;
      seen.add(path);
      if (!Object.hasOwn(NOT_LISTED, path)) todo.push(...importsOf(path));
    }
    seen.delete(ADAPTER);
    // Sonometer digests the adapter's own file and cases.json by itself.
    const loop = "edge/workers/overture/src/shell/chat/turn.ts";
    const read = "edge/workers/cadence/wrangler.jsonc";
    expect([...seen].sort()).toEqual([...FILES.filter((f) => f !== loop && f !== read), ...Object.keys(NOT_LISTED)].sort());
    expect(FILES).toEqual(expect.arrayContaining([loop, read]));
    for (const f of FILES) expect(existsSync(join(REPO, f)), f).toBe(true);
  });

  it("then our own harness's list of what decides a request is in it", () => {
    const listed = /const LOOP_FILES = \[(.*?)\]/s.exec(text("edge/workers/overture/evals/evaluation.ts"))?.[1] ?? "";
    const files = [...listed.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThan(0);
    expect(FILES).toEqual(expect.arrayContaining(files));
  });
});

