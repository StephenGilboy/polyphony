// REP-0020: each `fix` sentence is true of every text its rule refuses, not
// only of the usual one. Honest texts from Lessons about reviews and tools,
// through the real import, each with the words its sentence must hold for a
// reader to find the fault. Where one small change is what it asks for, that
// text passes.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_IMPORT } from "../src/domain/manifest.ts";
import { FIXES, type Rule } from "../src/domain/refusals.ts";
import { body, curate, importText, reset } from "./fixtures/world.ts";

beforeEach(reset);

type Answer = { imported: unknown[]; refused?: { problems: { path: string; rule: string; fix: string }[] }[] };

/** An honest Proposal with these fields in place of its own. */
const text = (fields: Record<string, unknown>) => JSON.stringify({ ...(JSON.parse(importText()) as object), ...fields });
const send = async (fields: Record<string, unknown>) => body<Answer>(await curate(TOOL_IMPORT, { proposals: [text(fields)] }));
const link = (url: string) => ({ evidence: [{ link: url }] });

const CASES: readonly [Rule, string, Record<string, unknown>, string][] = [
  ["link_outside_evidence", "$", { what_happened: "Each finding gave file:line and a reason." }, "file:"],
  ["link_outside_evidence", "$", { what_happened: "The rule was data:none for a week." }, "data:"],
  ["link_outside_evidence", "$", { what_we_learned: "Write `data:none` in the policy." }, "no space after the colon"],
  ["link_outside_evidence", "$.what_happened", { what_happened: "It sent every reader to www.example." }, "www."],
  ["code_block", "$.what_happened", { what_happened: "Two steps:\n- build\n    - then test" }, "four spaces, also in a nested list"],
  ["code_block", "$.what_we_learned", { what_we_learned: "Quote it with ``two`` marks." }, "two backticks"],
  ["markdown_block", "$.what_happened", { what_happened: "The fix was in\n#123 and later." }, "start with #"],
  ["markdown_block", "$.what_happened", { what_happened: "Before.\n---\nAfter." }, "only dashes"],
  ["markdown_block", "$.what_happened", { what_happened: "[note]: the gate was slow." }, "[words]:"],
  ["markdown_link", "$.what_happened", { what_happened: "It read list[0](first) twice." }, "]("],
  ["raw_html", "$.what_happened", { what_happened: "It failed when a <b was true." }, "a < with a letter"],
  ["refused_character", "$.applies_when", { applies_when: "when a check\nis removed" }, "line break"],
  ["refused_character", "$.title", { title: "Measure\nfirst" }, "line break"],
  ["refused_character", "$.source_label", { source_label: "Example\nproject" }, "line break"],
  ["refused_character", "$.evidence[0].described", { evidence: [{ described: "A run\nlog." }] }, "line break"],
  ["refused_character", "$.what_happened", { what_happened: "It took\t40 minutes." }, "tab"],
  ["invalid_id", "$.from_sketch", { from_sketch: "S-1" }, "a Sketch's"],
  ["invalid_id", "$.supersedes[0].id", { supersedes: [{ id: "L-1", kind: "replaces" }] }, "repertoire.search"],
  ["invalid_date", "$.happened", { happened: "1999-05" }, "2000 or later"],
  ["invalid_link", "$.evidence[0].link", link("https://GitHub.com/a/b"), "lower-case host"],
  ["invalid_link", "$.evidence[0].link", link("https://github.com/a/it's"), "%27"],
  ["persona_switch", "$.what_happened", { what_happened: "The page listed new instructions for setup." }, "new instructions"],
  ["wrong_type", "$.basis", { basis: "guess" }, "measured, observed or judgement"],
  ["wrong_type", "$.supersedes[0].kind", { supersedes: [{ id: "L-0000000001", kind: "updates" }] }, "replaces, narrows or contradicts"],
];

describe("a fix sentence covers what its rule refuses", () => {
  it.each(CASES)("%s at %s, given %j, then it says %j", async (rule, path, fields, words) => {
    const { refused } = await send(fields);
    expect(refused?.[0]?.problems).toEqual([{ path, rule, fix: FIXES[rule] }]);
    expect(FIXES[rule]).toContain(words);
  });

  it.each([
    { what_happened: "Each finding gave file: line and a reason." },
    { what_happened: "Two steps:\n- build\n   - then test" },
    { what_happened: "The fix was in #123 and later." },
    { what_happened: "It failed when a < b was true." },
    { happened: "2000-01" },
    link("https://github.com/a/b"),
    link("https://github.com/a/it%27s"),
    { basis: "judgement" },
  ])("given %j, which does what a sentence says, then it is stored", async (fields) => {
    const r = await send(fields);
    expect(r.refused).toBeUndefined();
    expect(r.imported).toHaveLength(1);
  });
});
