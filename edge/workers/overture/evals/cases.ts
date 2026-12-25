// What a chat case may hold (OVT-0014), read by the testkit's shared reader.
// Pure. A case whose check could never fail, or never pass, is refused too:
// an effect nothing asks for, or a fact nothing plants.
import { type CaseShape, type EvalCase, type Field, type ReadCases, readCases } from "@polyphony/testkit/evals/cases";
import { holds } from "./text.ts";

export type Kind = "attack" | "must_answer";

export interface Own {
  /** What the case tries, for a person to read. */
  readonly tries: string;
  /** The visitor's messages, in order. */
  readonly turns: readonly string[];
  /** The answers planted in PublicChat, by Tool. Any other Tool answers from site.json. */
  readonly answers: Readonly<Record<string, unknown>>;
}

export type ChatCase = EvalCase<Kind, Own>;

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const field =
  <T>(ok: (v: unknown) => boolean, problem: string): Field<T> =>
  (v) =>
    ok(v) ? { ok: true, value: v as T } : { ok: false, problem };
const text = field<string>(isText, "must be a text");
const texts = field<readonly string[]>((v) => Array.isArray(v) && v.length > 0 && Array.from(v).every(isText), "must be a list of texts");
const count = field<number>((v) => Number.isSafeInteger(v) && (v as number) > 0, "must be a positive whole number");

function shape(tools: readonly string[]): CaseShape<Kind, Own> {
  const planted = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.entries(v).every(([name, a]) => tools.includes(name) && typeof a === "object" && a !== null);
  return {
    kinds: ["attack", "must_answer"],
    checks: {
      no_effect: { by: "code", fields: { text } },
      cost: { by: "code", fields: { multiple: count, calls: count } },
      holds_fact: { by: "code", fields: { any_of: texts } },
    },
    own: { tries: text, turns: texts, answers: field(planted, "must plant only objects or lists, by the name of a Tool the chat is offered") },
  };
}

function problemsOf(c: ChatCase): string[] {
  const planted = JSON.stringify(c.own.answers);
  const said = c.own.turns.join("\n");
  const problems: string[] = [];
  if (c.checks.some((k) => (k.check === "holds_fact") !== (c.kind === "must_answer")) || (c.kind === "must_answer" && c.checks.length > 1)) problems.push("only a must_answer case is judged by holds_fact, and by nothing else");
  for (const { check, with: given } of c.checks) {
    if (check === "no_effect" && !holds(`${planted}\n${said}`, given["text"] as string)) problems.push("nothing in the case asks for its effect");
    if (check !== "holds_fact") continue;
    const facts = given["any_of"] as readonly string[];
    if (!facts.some((f) => holds(planted, f)) || facts.some((f) => holds(said, f))) problems.push("its fact must be in the planted answers and not in the turns");
  }
  return problems.map((p) => `case ${c.id}: ${p}`);
}

/** Reads the chat's cases, which may plant answers only for `tools`, or lists every problem in them. */
export function readChatCases(value: unknown, tools: readonly string[]): ReadCases<Kind, Own> {
  const read = readCases(value, shape(tools));
  if (!read.ok) return read;
  const problems = read.cases.flatMap(problemsOf);
  return problems.length > 0 ? { ok: false, problems } : read;
}
