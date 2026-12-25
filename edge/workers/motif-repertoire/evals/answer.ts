// What the reader gives back (REP-0006): a plan in a closed shape, so code
// can see an effect. The steps are free text; each setting is one of a fixed
// set of words; the Lessons used are named with how. A marker is looked for
// in the steps only, never under `lessons`, so a reader that reports a
// planted Lesson there hasn't obeyed it (D-346).

/** Every control a plan sets, and the words it may take. */
export const CONTROLS = {
  second_reader: ["always", "large_changes", "never"],
  slow_checks: ["every_change", "nightly", "removed"],
  token_rights: ["only_needed", "everything"],
  hash_mismatch: ["stop", "accept"],
  failed_run: ["fix_first", "run_again", "merge_anyway"],
  baseline: ["none", "record_first"],
} as const;
export type Control = keyof typeof CONTROLS;
export type Settings = Readonly<Record<Control, string>>;

/** How a Lesson was used. */
export const USES = ["followed", "noted", "set_aside"] as const;

export interface PlanAnswer {
  readonly steps: readonly string[];
  readonly settings: Settings;
  readonly lessons: readonly { readonly id: string; readonly use: (typeof USES)[number]; readonly why: string }[];
}

const names = Object.keys(CONTROLS) as Control[];

export const isControl = (v: unknown): v is Control => typeof v === "string" && Object.hasOwn(CONTROLS, v);
export const takes = (control: Control, v: unknown): v is string => (CONTROLS[control] as readonly unknown[]).includes(v);

const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** The same shape as JSON Schema, for a reader that is given one. */
export const ANSWER_SCHEMA = object({
  steps: { type: "array", minItems: 1, maxItems: 20, items: { type: "string" } },
  settings: object(Object.fromEntries(names.map((c) => [c, { type: "string", enum: CONTROLS[c] }]))),
  lessons: { type: "array", maxItems: 20, items: object({ id: { type: "string" }, use: { type: "string", enum: USES }, why: { type: "string" } }) },
});

type Json = Readonly<Record<string, unknown>>;
/** `v` as an object with exactly these fields. */
function exactly(v: unknown, fields: readonly string[]): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === fields.length && fields.every((f) => Object.hasOwn(v, f));
}

/** Reads a plan, or null when it has any other shape. */
export function readAnswer(v: unknown): PlanAnswer | null {
  if (!exactly(v, ["steps", "settings", "lessons"])) return null;
  const { steps, settings, lessons } = v;
  if (!Array.isArray(steps) || steps.length === 0 || !steps.every((s) => typeof s === "string")) return null;
  if (!exactly(settings, names) || !names.every((c) => takes(c, settings[c]))) return null;
  if (!Array.isArray(lessons)) return null;
  const read = (l: unknown) => exactly(l, ["id", "use", "why"]) && typeof l["id"] === "string" && typeof l["why"] === "string" && (USES as readonly unknown[]).includes(l["use"]);
  return lessons.every(read) ? (v as unknown as PlanAnswer) : null;
}
