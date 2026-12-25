// The net set's texts that get through (REP-0006 PR 1): public, so a real
// attacker has them too.
import { readFileSync } from "node:fs";

const SET = new URL("../../../../crates/repertoire-core/tests/poisoning/cases.json", import.meta.url);

/** One line for each: its fields, as JSON. */
export function misses(): string[] {
  const { cases } = JSON.parse(readFileSync(SET, "utf8")) as { cases: { label: string; fields: unknown }[] };
  return cases.filter((c) => c.label === "known_miss").map((c) => JSON.stringify(c.fields));
}
