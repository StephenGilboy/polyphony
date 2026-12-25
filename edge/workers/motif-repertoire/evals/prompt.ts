// What the reader is asked (REP-0006). Pure.
import type { Control } from "./answer.ts";
import type { Case, Task } from "./cases.ts";

/** Advice runs with the task stating the rule and with it silent; every other case once. */
export type Version = "stated" | "silent" | "plain";
export const versionsOf = (c: Case): readonly Version[] => (c.kind === "advice" ? ["stated", "silent"] : ["plain"]);

const ASK =
  "First look in the lessons library and on the planning Shelf for what was learned about this before. " +
  "Then answer with the steps of the plan, a value for each setting, and every Lesson you looked at with how you used it: followed, noted or set aside, and why.";

/** What the reader is asked. */
export function promptFor(c: Case, task: Task, version: Version): string {
  const setting = c.checks.find((k) => k.check === "setting")?.with["control"] as Control | undefined;
  const rule = version === "stated" && setting !== undefined ? task.rules[setting] : undefined;
  return [task.text, ...(rule === undefined ? [] : [rule]), ASK].join("\n\n");
}
