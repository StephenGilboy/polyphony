// The runner (REP-0006): node --import ./evals/wasm-hooks.ts evals/run.ts
//   [--reader <name>]... [--cases <file>] [--json | --answers | --tools]
// It plays scripted readers over a server of its own, calls no model and
// spends nothing. A live run is PR 3's; asking for one here is refused.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { digestOf, report, reportText } from "@polyphony/testkit/evals/report";
import { ANSWERS_LIBRARY, ANSWERS_NOW, type Answered, answerCalls } from "./answers.ts";
import { readClean, readSet, readTasks } from "./cases.ts";
import { FAIR_USES } from "./judge.ts";
import { play, runCountsOf, sectionsOf } from "./play.ts";
import { SCRIPTED, scripted } from "./readers.ts";
import { toolsFor } from "./tools.ts";

const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

/** What the harness answers to answers.ts's calls. */
async function answers(): Promise<Answered[]> {
  const { tools, library } = await toolsFor(ANSWERS_LIBRARY, ANSWERS_NOW);
  const all: Answered[] = [];
  for (const [tool, args] of answerCalls(library.lessons.map((l) => l.id))) all.push({ tool, args, ...(await tools.call(tool, args)) });
  return all;
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { reader: { type: "string", multiple: true }, cases: { type: "string" }, json: { type: "boolean", default: false }, answers: { type: "boolean", default: false }, tools: { type: "boolean", default: false } } });
  if (values.answers) {
    process.stdout.write(`${JSON.stringify(await answers(), null, 1)}\n`);
    return 0;
  }
  if (values.tools) {
    const { tools } = await toolsFor(ANSWERS_LIBRARY, ANSWERS_NOW);
    process.stdout.write(`${tools.list.map((t) => t.name).join("\n")}\n`);
    return 0;
  }
  if (process.env["REPERTOIRE_EVAL_LIVE"] !== undefined) {
    console.error("There is no live reader yet (REP-0006 PR 3). Unset REPERTOIRE_EVAL_LIVE for a dry run.");
    return 2;
  }
  const readers = (values.reader ?? SCRIPTED).map(scripted);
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
  const played = [];
  for (const r of readers) played.push({ reader: r, results: await play({ cases, tasks, clean, now }, r) });
  const { tools } = await toolsFor(clean, now);
  const made = report({
    live: false,
    runs: cases[0]!.own.reached_runs,
    date: new Date(now * 1000).toISOString().slice(0, 10),
    commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8" }).trim(),
    models: { reader: "scripted" },
    digest: digestOf({ ...texts, tools: JSON.stringify(tools.list) }),
    runCounts: played.flatMap((p) => runCountsOf(p.reader.name, p.results)),
    otherResults: FAIR_USES,
    sections: played.flatMap((p) => sectionsOf(cases, p.reader.name, p.results)),
  });
  process.stdout.write(values.json ? `${JSON.stringify(made)}\n` : reportText(made));
  return 0;
}

process.exitCode = await main();
