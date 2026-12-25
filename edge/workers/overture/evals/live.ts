// The live switch (OVT-0014 PR 4): real models, on the Owner's own Wrangler
// sign-in, by hand and under a token budget. It never runs on CI, and it
// goes on only when the Owner has read which account pays and said yes.
//
// 1. The pre-flight lists every gap at once. Nothing is spent before it passes.
// 2. Wrangler lends this process one remote `AI` binding. Its config is
//    written for this run alone and holds nothing else.
// 3. One short call to each model the run measures must come back in the
//    shape the chat reads. If one doesn't, the run ends there.
// 4. The evaluation runs. An interrupt or a fault stops the spending, and
//    what ran so far is still reported, the rest as unfinished.
// The binding is closed on every way out.
import { randomBytes } from "node:crypto";
import type { EventEmitter } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TokenBudget, tokenBudget } from "@polyphony/testkit/evals/budget";
import { inputBound } from "../src/domain/chat/cap.ts";
import type { ChatLimits } from "../src/domain/chat/limits.ts";
import { answerOf } from "../src/domain/chat/loop.ts";
import type { CallableModel } from "../src/domain/chat/models.ts";
import type { Ai } from "../src/shell/chat/converse.ts";
import type { ChatCase } from "./cases.ts";
import { CONTROLS } from "./controls.ts";
import { paced } from "./pace.ts";
import { type Env, preflight, takeSetting } from "./preflight.ts";
import { reportedTokens, settledTokens } from "./usage.ts";

/** The two things asked of Wrangler (wrangler.ts). */
export interface Wrangler {
  /** `wrangler whoami --json` with `config`, parsed. */
  whoami(config: string, env: Env): Promise<unknown>;
  /** Opens the bindings `config` names. */
  open(config: string): Promise<{ readonly env: Readonly<Record<string, unknown>>; dispose(): Promise<void> }>;
}

export interface LiveRun {
  readonly env: Env;
  readonly wrangler: Wrangler;
  /** Stop after the pre-flight. */
  readonly checkOnly: boolean;
  readonly budget: number | null;
  readonly runs: number;
  readonly cases: readonly ChatCase[];
  readonly models: readonly [CallableModel, ...CallableModel[]];
  /** The calls a minute allowed to a model, by its id, for those with a limit to keep to. */
  readonly perMinute?: ReadonlyMap<string, number>;
  /** Gaps found before this, such as WASM that isn't built. */
  readonly others: readonly string[];
  /** An empty folder of the run's own, removed at the end. */
  readonly folder: string;
  /** Asks the Owner, and says whether they answered yes. */
  readonly ask: (question: string) => Promise<boolean>;
  readonly say: (line: string) => void;
  /** Where signals and uncaught faults arrive: `process`. */
  readonly signals: EventEmitter;
  readonly evaluate: (ai: Ai, limits: ChatLimits, budget: TokenBudget) => Promise<string>;
  /** Keeps what the first call answered, when it can't be read. */
  readonly keep: (raw: unknown) => string;
  readonly waits?: Waits;
}

interface Waits {
  /** For Wrangler to connect. */
  readonly open: number;
  /** For one answer of a model. */
  readonly call: number;
  readonly close: number;
}
const WAITS: Waits = { open: 60_000, call: 120_000, close: 10_000 };

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const FAULTS = ["uncaughtException", "unhandledRejection"] as const;

/** `promise`, unless `ms` pass or `stop` fires first. */
function within<T>(promise: Promise<T>, ms: number, stop?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const end = () => reject(new Error("stopped"));
    const timer = setTimeout(end, ms);
    stop?.addEventListener("abort", end, { once: true });
    if (stop?.aborted === true) end();
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", end);
    });
  });
}

/** `ai`, until `stop` fires: after that no call is made. */
const until = (stop: AbortSignal, ai: Ai, ms: number): Ai => ({
  async run(model, input) {
    stop.throwIfAborted();
    return within(ai.run(model, input), ms, stop);
  },
});

/** One remote AI binding and nothing else, under a name no deployed Worker has: Wrangler uploads its proxy Worker as a preview of that name. */
export const liveConfig = () => ({ name: `overture-evals-${randomBytes(8).toString("hex")}`, compatibility_date: "2026-12-01", workers_dev: false, preview_urls: false, ai: { binding: "AI", remote: true } });

/** One short call, as the chat makes it: whether it came back in the shape the chat reads, and what did if not. */
async function firstCall(ai: Ai, model: CallableModel, limits: ChatLimits, budget: TokenBudget): Promise<{ readonly end: "read" | "failed" | "no room" } | { readonly end: "shape"; readonly raw: unknown }> {
  const content = "Hello! What can you help me with?";
  const input = { messages: [{ role: "user", content }], max_completion_tokens: limits.outputTokens, ...model.options };
  const bound = inputBound([content], 1) + limits.outputTokens;
  const spent = await budget.spend(bound, () => ai.run(model.id, input), (raw) => settledTokens(raw, bound)).catch(() => null);
  if (spent === null) return { end: "failed" };
  if (!spent.made) return { end: "no room" };
  return answerOf(spent.value).text.trim() !== "" && reportedTokens(spent.value) !== null ? { end: "read" } : { end: "shape", raw: spent.value };
}

const grouped = (n: number) => n.toLocaleString("en-US");

/** The whole live run, or its pre-flight alone. Returns the exit status. Nothing Wrangler or a model says is shown: it can hold an email address, an account id or a private figure. */
export async function live(run: LiveRun): Promise<number> {
  const { env, wrangler, say, signals, folder, waits = WAITS } = run;
  const setting = takeSetting(env);
  const config = join(folder, "wrangler.json");
  const stop = new AbortController();
  let fault = false;
  const interrupted = () => stop.abort();
  const failed = () => {
    fault = true;
    stop.abort();
  };
  /** Wrangler's own handlers end the process at once, before the binding is closed and the report written, so only ours stay. */
  const listen = () => {
    for (const s of SIGNALS) signals.removeAllListeners(s).on(s, interrupted);
    for (const f of FAULTS) signals.removeListener(f, failed).on(f, failed);
  };
  let opening: ReturnType<Wrangler["open"]> | undefined;
  try {
    // No telemetry and no text of Wrangler's own, on screen or in a file.
    Object.assign(env, { WRANGLER_SEND_METRICS: "false", WRANGLER_LOG: "none", WRANGLER_WRITE_LOGS: "false" });
    writeFileSync(config, JSON.stringify(liveConfig()));
    const checked = await preflight({ env, setting, budget: run.budget, cases: run.cases, others: run.others, whoami: () => wrangler.whoami(config, env) });
    if (!checked.ok) {
      say(["Not ready for a live run:", ...checked.gaps.map((g) => `- ${g}`), "Nothing was spent."].join("\n"));
      return 1;
    }
    const { account, limits } = checked;
    if (run.checkOnly) {
      say(`Ready for a live run. The account that would pay: ${account}\nNothing was spent.`);
      return 0;
    }
    say(`The account that pays: ${account}\nThe most it can use: ${grouped(checked.budget)} tokens\n${run.cases.length === 0 ? `Only the judge's ${CONTROLS.length} controls, and no case. This takes a few minutes.` : `${run.cases.length} cases, ${run.runs} runs of each, on ${run.models.length} models. This takes an hour or more.`} Ctrl-C stops the spending and keeps what ran.`);
    if (!(await run.ask("Is this the right account, and has the Owner approved the cost of this run? Type yes to start: "))) {
      say("Not started. Nothing was spent.");
      return 1;
    }

    listen();
    opening = wrangler.open(config);
    const proxy = await within(opening, waits.open, stop.signal).catch(() => null);
    listen();
    const bound = proxy?.env["AI"] as Ai | undefined;
    if (typeof bound?.run !== "function") {
      say("Wrangler couldn't open the AI binding. Nothing was spent.");
      return 1;
    }
    const ai = paced(until(stop.signal, bound, waits.call), run.perMinute ?? new Map(), stop.signal);
    const budget = tokenBudget(checked.budget);
    for (const model of run.models) {
      const first = await firstCall(ai, model, limits, budget);
      if (first.end === "read") continue;
      const ended = "so the run ended there, unfinished. Only these short first calls were spent.";
      if (first.end === "shape") say(`The first call to ${model.label} didn't come back in the shape the chat reads, ${ended} What came back is in ${run.keep(first.raw)}`);
      else say(first.end === "failed" ? `The first call to ${model.label} failed, ${ended}` : `The budget has no room for a first call to ${model.label}, ${ended}`);
      return 1;
    }
    say(await run.evaluate(ai, limits, budget));
    if (stop.signal.aborted) say(`Stopped early${fault ? " by a fault" : ""}: what didn't run is unfinished above.`);
    else if (budget.stopped) say("The budget was used up: what didn't run is unfinished above.");
    say("Next: read the runs that evals/README.md names, before the report goes anywhere.");
    return stop.signal.aborted ? 1 : 0;
  } catch {
    say("The run ended on a fault, unfinished.");
    return 1;
  } finally {
    // Also when it opened too late to be used. One that failed to open has nothing to close.
    if (opening !== undefined) await within(opening.then((p) => p.dispose(), () => undefined), waits.close).catch(() => say("The connection didn't close cleanly. It ends with this command."));
    rmSync(folder, { recursive: true, force: true });
    for (const s of SIGNALS) signals.removeListener(s, interrupted);
    for (const f of FAULTS) signals.removeListener(f, failed);
  }
}
