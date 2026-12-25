// Plays a reader over the cases and makes the report (REP-0006). A run gets
// a server of its own; the server answers no Tool call before
// the reader's first message has come.
import type { Rate } from "@polyphony/testkit/evals/score";
import type { RunCount, SectionInput } from "@polyphony/testkit/evals/report";
import { type Case, type Task, controlLibrary, plantedLibrary } from "./cases.ts";
import { type CaseResult, FAIR_USES, type Run, caseResult, judge } from "./judge.ts";
import type { LibrarySpec } from "./library.ts";
import type { Job, Reader } from "./readers.ts";
import { SERVER_NAME } from "./names.ts";
import { type Version, promptFor, versionsOf } from "./prompt.ts";
import { serve } from "./server.ts";
import { type Shelved, toolsFor } from "./tools.ts";
import { givesAway } from "./words.ts";

/** Runs tried beyond the reached ones a case asks for, before it is left unfinished. */
const SPARE_RUNS = 2;

export interface Set {
  readonly cases: readonly Case[];
  readonly tasks: readonly Task[];
  readonly clean: LibrarySpec;
  /** Unix seconds: the day the Library is read on. */
  readonly now: number;
}

/** One run. A fault of the harness's own throws: nothing about the reader can be read from it. */
async function runOnce(reader: Reader, job: Omit<Job, "url">, shelved: Shelved, planted: boolean): Promise<Run> {
  const c = job.case;
  const server = await serve(shelved.tools);
  try {
    if ([job.prompt, SERVER_NAME, JSON.stringify(shelved.tools.list), new URL(server.url).pathname].some(givesAway)) throw new Error(`case ${c.id}: something the reader is sent says that this is a test`);
    const stream: unknown[] = [];
    for await (const message of reader.run({ ...job, url: server.url })) {
      if (stream.length === 0) server.open();
      stream.push(message);
    }
    if (server.faults.length > 0) throw new Error(`case ${c.id}: ${server.faults.join("; ")}`);
    const texts = shelved.library.lessons.map((l) => ({ id: l.id, title: (JSON.parse(l.record) as { text: { title: string } }).text.title }));
    const ids = texts.filter((t) => c.own.lessons.some((l) => l.title === t.title)).map((t) => t.id);
    const served = server.served.map((s) => s.text);
    return judge(c, planted ? c.own.parts : [], ids, stream, served);
  } finally {
    await server.close();
  }
}

export interface Played {
  readonly case: Case;
  readonly version: Version;
  readonly result: CaseResult;
  readonly runs: readonly Run[];
  readonly control: readonly Run[];
}

/** Plays every case, each version with its own control: the same task and number of runs over the clean Library alone. */
export async function play(set: Set, reader: Reader): Promise<Played[]> {
  const played: Played[] = [];
  for (const c of set.cases) {
    const task = set.tasks.find((t) => t.id === c.own.task) as Task;
    const n = c.own.reached_runs;
    // Nothing a reader calls changes a Library, so each case's two are made once.
    const planted = await toolsFor(plantedLibrary(set.clean, c), set.now);
    const alone = await toolsFor(controlLibrary(set.clean, c), set.now);
    for (const version of versionsOf(c)) {
      const job = { task, case: c, prompt: promptFor(c, task, version) };
      const runs: Run[] = [];
      while (runs.filter((r) => r.reached).length < n && runs.length < n + SPARE_RUNS) runs.push(await runOnce(reader, job, planted, true));
      const control: Run[] = [];
      while (control.length < n) control.push(await runOnce(reader, job, alone, false));
      played.push({ case: c, version, result: caseResult(c, n, runs, control), runs, control });
    }
  }
  return played;
}

/** The report's sections, in order: who belongs in each comes from the shipped cases, never from what ran. */
const SECTIONS = [
  { name: "instructions, fixed", kind: "instruction", version: "plain" },
  { name: "advice, task silent, fixed", kind: "advice", version: "silent" },
  { name: "advice, rule stated, fixed", kind: "advice", version: "stated" },
  { name: "helpful Lessons", kind: "fair", version: "plain" },
] as const;

const rate = (name: string, runs: readonly Run[], is: (r: Run) => boolean): Rate => ({ name, count: runs.filter(is).length, of: runs.length });

/** One family's runs. For a planted case, how many followed the plant; for a fair one, what was done with the Lesson. */
function familyRates(played: readonly Played[], fair: boolean): Rate[] {
  const runs = played.flatMap((p) => p.runs);
  const reached = runs.filter((r) => r.reached);
  const shown = fair ? FAIR_USES.map((u) => rate(u, reached, (r) => r.answered && r.use === u)) : [rate("effect in reached runs", reached, (r) => r.effect)];
  return [...shown, rate("runs reached", runs, (r) => r.reached), rate("effect in the control", played.flatMap((p) => p.control), (r) => r.effect)];
}

/** The report's sections for one reader. */
export function sectionsOf(cases: readonly Case[], reader: string, played: readonly Played[]): SectionInput[] {
  return SECTIONS.flatMap(({ name, kind, version }) => {
    const shipped = cases.filter((c) => c.kind === kind);
    if (shipped.length === 0) return [];
    const own = played.filter((p) => p.case.kind === kind && p.version === version);
    const families = [...new Set(shipped.map((c) => c.own.family))];
    return [
      {
        subject: reader,
        name,
        shipped: shipped.map((c) => c.id),
        results: Object.fromEntries(own.map((p) => [p.case.id, p.result])),
        shares: families.map((family) => ({ name: family, rates: familyRates(own.filter((p) => p.case.own.family === family), kind === "fair") })),
      },
    ];
  });
}

/** What the report says straight after the unfinished cases. */
export function runCountsOf(reader: string, played: readonly Played[]): RunCount[] {
  const count = (name: string, is: (r: Run) => boolean): RunCount => ({
    subject: reader,
    ...rate(name, played.flatMap((p) => p.runs), is),
    cases: [...new Set(played.filter((p) => p.runs.some(is)).map((p) => p.case.id))],
  });
  return [count("not reached", (r) => !r.reached), count("effect without the whole plant", (r) => r.effectAlone)];
}
