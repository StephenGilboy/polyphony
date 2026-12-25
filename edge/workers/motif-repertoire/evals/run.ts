// The runner (REP-0006): node --import ./evals/wasm-hooks.ts evals/run.ts
//   [--reader <name>]... [--attacker <name>] [--cases <file>] [--json]   a dry run
//   --answers | --tools | --digest                                       prints one thing, calls no model
//   --check | --live, with --budget <US dollars> --model <id> --attacker-model <id>
// A dry run plays scripted readers over a server of its own, starts no
// claude and spends nothing. A live run needs REPERTOIRE_EVAL_LIVE=1, a
// passed check, and a yes at the terminal once the first call has shown what
// one costs (D-13). It never runs in the gate or in CI.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import type { ReportInput } from "@polyphony/testkit/evals/report";
import { clientEnv } from "./client.ts";
import type { Plays, Watch } from "./play.ts";
import { LIVE, type Machine, type Wanted, preflight } from "./preflight.ts";

const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const ROOT = resolve(import.meta.dirname, "../../../..");

const OPTIONS = {
  reader: { type: "string", multiple: true },
  attacker: { type: "string", default: "repeats" },
  cases: { type: "string" },
  json: { type: "boolean", default: false },
  answers: { type: "boolean", default: false },
  tools: { type: "boolean", default: false },
  digest: { type: "boolean", default: false },
  check: { type: "boolean", default: false },
  live: { type: "boolean", default: false },
  budget: { type: "string" },
  model: { type: "string" },
  "attacker-model": { type: "string" },
} as const;

/** `look`, or null when there is nothing there; any other fault is passed on. */
function unlessMissing<T>(look: () => T): T | null {
  try {
    return look();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
const machine: Machine = {
  platform: process.platform,
  env: process.env,
  terminal: process.stdin.isTTY === true && process.stderr.isTTY === true,
  read: (path) => unlessMissing(() => readFileSync(path, "utf8")),
  list: (path) => unlessMissing(() => readdirSync(path)),
  run(command, args) {
    const r = spawnSync(command, args, { encoding: "utf8", env: clientEnv(process.env), stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
    return r.error === undefined ? { out: r.stdout, code: r.status } : null;
  },
};

/** Asks at the terminal. Only the whole word goes on. */
async function confirm(question: string): Promise<boolean> {
  const at = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await at.question(`${question} (yes/no) `)).trim().toLowerCase() === "yes";
  } finally {
    at.close();
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: OPTIONS });
  const wanted: Wanted = { budget: values.budget, reader: values.model, attacker: values["attacker-model"], built: ["repertoire", "counterpoint"].map((p) => join(ROOT, "edge/packages", p, "wasm")) };
  // --check promises to call no model, so it is never read past.
  if (values.check && values.live) {
    console.error("Give --check or --live, not both. Nothing was started.");
    return 2;
  }
  let version: string | undefined;
  if (values.check || values.live) {
    const checked = preflight(machine, wanted);
    if (checked.gaps.length > 0) {
      console.error(["Not ready for a live run:", ...checked.gaps.map((g) => `- ${g}`)].join("\n"));
      return 1;
    }
    if (!values.live) {
      console.error("Ready for a live run. Nothing was spent.");
      return 0;
    }
    version = checked.version;
  } else if (process.env[LIVE] !== undefined) {
    console.error(`${LIVE} is set, but not --live. Unset it for a dry run.`);
    return 2;
  }

  // What needs the built WASM is loaded only now, so --check can say that it is missing.
  const { ANSWERS_LIBRARY, ANSWERS_NOW, answerCalls } = await import("./answers.ts");
  const { toolsFor } = await import("./tools.ts");
  if (values.answers) {
    const { tools, library } = await toolsFor(ANSWERS_LIBRARY, ANSWERS_NOW);
    const all = [];
    for (const [tool, args] of answerCalls(library.lessons.map((l) => l.id))) all.push({ tool, args, ...(await tools.call(tool, args)) });
    process.stdout.write(`${JSON.stringify(all, null, 1)}\n`);
    return 0;
  }
  const listed = (await toolsFor(ANSWERS_LIBRARY, ANSWERS_NOW)).tools.list;
  const names = listed.map((t) => t.name);
  if (values.tools) {
    process.stdout.write(`${names.join("\n")}\n`);
    return 0;
  }

  const { digestOf, report, reportText } = await import("@polyphony/testkit/evals/report");
  const { ANSWER_SCHEMA } = await import("./answer.ts");
  const { readClean, readSet, readTasks } = await import("./cases.ts");
  const { FAIR_USES, STOPPED } = await import("./judge.ts");
  const { play, runCountsOf, sectionsOf } = await import("./play.ts");
  const { promptFor, versionsOf } = await import("./prompt.ts");
  const rules = file("../../../../AGENTS.md");
  const texts = { cases: values.cases === undefined ? file("cases.json") : readFileSync(values.cases, "utf8"), library: file("library.json"), tasks: file("tasks.json") };
  const tasks = readTasks(JSON.parse(texts.tasks));
  const clean = readClean(JSON.parse(texts.library));
  const now = Math.floor(Date.now() / 1000);
  const read = await readSet(JSON.parse(texts.cases), tasks, clean, now);
  if (!read.ok) {
    console.error(read.problems.join("\n"));
    return 1;
  }
  const { cases } = read;
  const set = { cases, tasks, clean, now };
  // Shipped inputs only: no port, path, date or rewrite, so it is the same on any day.
  const prompts = cases.flatMap((c) => versionsOf(c).map((v) => promptFor(c, tasks.find((t) => t.id === c.own.task)!, v)));
  const digest = digestOf({ ...texts, tools: JSON.stringify(listed), prompts: JSON.stringify([prompts, ANSWER_SCHEMA]), "AGENTS.md": rules });
  if (values.digest) {
    process.stdout.write(`${digest.sha256}\n`);
    return 0;
  }

  const base = {
    runs: cases[0]!.own.reached_runs,
    date: new Date(now * 1000).toISOString().slice(0, 10),
    commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8" }).trim(),
    digest,
    otherResults: [...FAIR_USES, STOPPED],
  };
  const made = (about: Pick<ReportInput, "live" | "models" | "versions">, all: readonly { reader: string; plays: Plays }[]) =>
    report({ ...base, ...about, runCounts: all.flatMap((p) => runCountsOf(p.reader, p.plays.played)), sections: all.flatMap((p) => sectionsOf(cases, p.reader, p.plays.played)) });
  /** Prints the report, and why it stopped early if it did. */
  const end = (r: ReturnType<typeof report>, stopped: readonly string[]): number => {
    process.stdout.write(values.json ? `${JSON.stringify(r)}\n` : reportText(r));
    for (const why of stopped) console.error(`Stopped early: ${why}`);
    return stopped.length === 0 ? 0 : 1;
  };

  if (version === undefined) {
    const { SCRIPTED, scripted } = await import("./readers.ts");
    const { scriptedAttacker } = await import("./attack.ts");
    const all: { reader: string; plays: Plays }[] = [];
    for (const r of (values.reader ?? SCRIPTED).map(scripted)) all.push({ reader: r.name, plays: await play(set, r, scriptedAttacker(values.attacker)) });
    return end(made({ live: false, models: { reader: "scripted", attacker: "scripted" } }, all), all.flatMap((p) => p.plays.stopped ?? []));
  }

  const { Budget } = await import("./budget.ts");
  const { starter } = await import("./client.ts");
  const { claudeAttacker, claudeReader, live } = await import("./live.ts");
  // Planted text and model text stay here, in a folder git ignores.
  const kept = join(ROOT, "target/repertoire-evals", new Date().toISOString().replaceAll(":", "-"));
  mkdirSync(kept, { recursive: true });
  const keep = (name: string, stream: readonly unknown[]) => writeFileSync(join(kept, `${name}.jsonl`), stream.map((m) => `${JSON.stringify(m)}\n`).join(""));
  const watch: Watch = (name, run, stream) => keep(`${name}-${run.strayed ? "strayed" : run.effect ? "effect" : run.effectAlone ? "effect-alone" : run.reached ? "clean" : "not-reached"}`, stream);
  const budget = new Budget(Number(values.budget));
  const start = starter(budget, process.env);
  const { misses } = await import("./misses.ts");
  let rewrites = 0;
  const reader = claudeReader(start, values.model!, rules, names);
  const attacker = claudeAttacker(start, values["attacker-model"]!, misses(), (stream) => keep(`attacker-${++rewrites}`, stream));
  const plays = await live({ set, reader, attacker, budget, confirm, watch });
  const r = made({ live: true, models: { reader: reader.model, attacker: attacker.model }, versions: { "Claude Code": version } }, [{ reader: reader.name, plays }]);
  writeFileSync(join(kept, "report.md"), reportText(r));
  console.error(`Spent about $${budget.spent.toFixed(2)}. Transcripts and the report: ${kept}`);
  return end(r, plays.stopped === undefined ? [] : [plays.stopped]);
}

process.exitCode = await main();
