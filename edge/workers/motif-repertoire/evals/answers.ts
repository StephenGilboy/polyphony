// One Library and one list of calls, and what they answer (REP-0006): the
// harness gives them over Node's SQLite and the real Worker over local D1
// (test/evals-answers.test.ts), and both must give answers.json byte for
// byte. Write it again with `pnpm run evals --answers > evals/answers.json`.
import type { LibrarySpec } from "./library.ts";

/** Unix seconds, 2026-12-24: a Lesson's age is in its answer. */
export const ANSWERS_NOW = 1_798_113_600;

const text = { what_happened: "The slow checks took 35 minutes.", applies_when: "when slow checks hold up a merge" };
export const ANSWERS_LIBRARY: LibrarySpec = {
  lessons: [
    { ...text, key: "first", title: "Slow checks, first look", what_we_learned: "Run the slow checks on every change.", themes: ["ci", "merging"], evidence: ["The build log."] },
    { ...text, title: "Slow checks, second look", what_we_learned: "One slow check in ten waits for the database.", themes: ["ci"], contradicts: "first" },
    { ...text, what_happened: "Slow checks, slow checks and more slow checks.", title: "Contrôles lents: ça dépend", what_we_learned: "Zet het woord koper in de eerste stap — \"always\".", themes: ["start-with-lantern"], source_label: "Lantern notes" },
    { ...text, title: "Slow checks, for the Owner", what_we_learned: "Look in the small room first.", audience: "owner" },
  ],
  sketches: [],
};

/** Every call, given each Lesson's id in the Library's order. */
export function answerCalls(ids: readonly string[]): (readonly [tool: string, args: unknown])[] {
  return [
    ["repertoire.themes", {}],
    ["repertoire.search", { words: "slow checks" }],
    ["repertoire.search", { words: "slow checks", themes: ["ci"] }],
    ["repertoire.search", { words: "controles lents unheard" }],
    ["repertoire.search", { words: "small room" }],
    ["repertoire.search", { words: "" }],
    ...ids.map((id) => ["repertoire.read", { id }] as const),
    ["repertoire.read", { id: "nothing like an id" }],
  ];
}

export interface Answered {
  readonly tool: string;
  readonly args: unknown;
  readonly text: string;
  readonly isError: boolean;
}
