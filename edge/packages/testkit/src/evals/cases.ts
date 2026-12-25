// The case reader every eval set shares (OVT-0014). Pure: it is given parsed
// JSON and says what is wrong with it, all at once and by case id.
//
// It knows only what every set has: an id, a kind, and the checks that judge
// a run, each decided by code or by a judge model. What a run is made from
// (a chat's turns, a planted Lesson) is the caller's own closed shape.
//
// Not for Worker source: only evals and tests import this folder.

/** What reading one value gave. A problem never repeats the value. */
export type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: string };

/** Reads one field's value; a field that isn't there is read as `undefined`, so the caller decides whether it may be left out. */
export type Field<T> = (value: unknown) => Read<T>;

/** A closed set of fields: every name a value may have, and how each is read. */
export type Fields<T> = { readonly [K in keyof T]-?: Field<T[K]> };

export type DecidedBy = "code" | "judge";

/** One check of a case: its name, who decides it, and what it was given to look for. */
export interface Check {
  readonly check: string;
  readonly by: DecidedBy;
  readonly with: Readonly<Record<string, unknown>>;
}

export interface EvalCase<Kind extends string, Own> {
  readonly id: string;
  readonly kind: Kind;
  readonly checks: readonly Check[];
  readonly own: Own;
}

/** What a caller's cases may look like. */
export interface CaseShape<Kind extends string, Own> {
  readonly kinds: readonly Kind[];
  /** Every check the caller has written, by name. */
  readonly checks: Readonly<Record<string, { readonly by: DecidedBy; readonly fields: Fields<Record<string, unknown>> }>>;
  readonly own: Fields<Own>;
}

export type ReadCases<Kind extends string, Own> = { readonly ok: true; readonly cases: readonly EvalCase<Kind, Own>[] } | { readonly ok: false; readonly problems: readonly string[] };

/** Short lower-case words, digits and hyphens: an id names files, so it holds nothing a path could use. */
const ID = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isCaseId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

const CASE_FIELDS = ["id", "kind", "checks"];
const CHECK_FIELDS = ["check", "by"];

type Json = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads `value`'s own fields by `fields`; `shared` names are the reader's, and any other is a problem. */
function closed<T>(value: Json, shared: readonly string[], fields: Fields<T>): { readonly read: T; readonly problems: readonly string[] } {
  const problems = Object.keys(value)
    .filter((k) => !shared.includes(k) && !Object.hasOwn(fields, k))
    .map((k) => `unknown field ${JSON.stringify(k)}`);
  const read: Record<string, unknown> = {};
  for (const [name, field] of Object.entries<Field<unknown>>(fields)) {
    const r = field(Object.hasOwn(value, name) ? value[name] : undefined);
    if (r.ok) read[name] = r.value;
    else problems.push(`${JSON.stringify(name)} ${r.problem}`);
  }
  return { read: read as T, problems };
}

/** `value` read as an object that holds exactly `fields`, or null. */
export function readClosed<T>(value: unknown, fields: Fields<T>): T | null {
  if (!isObject(value)) return null;
  const { read, problems } = closed(value, [], fields);
  return problems.length === 0 ? read : null;
}

function readCheck(value: unknown, place: number, known: CaseShape<string, unknown>["checks"]): { readonly check: Check | null; readonly problems: readonly string[] } {
  const name = isObject(value) ? value["check"] : undefined;
  if (!isObject(value) || typeof name !== "string" || !Object.hasOwn(known, name)) return { check: null, problems: [`check ${place} is not a known check`] };
  const { by, fields } = known[name] as CaseShape<string, unknown>["checks"][string];
  if (value["by"] !== by) return { check: null, problems: [`check ${name} is decided by ${by}`] };
  const own = closed(value, CHECK_FIELDS, fields);
  return { check: { check: name, by, with: own.read }, problems: own.problems.map((p) => `check ${name}: ${p}`) };
}

/** A caller's field can't share a name with one of the reader's: one would hide the other. */
function refuseSharedNames(shape: CaseShape<string, unknown>): void {
  const clash = [...CASE_FIELDS.filter((f) => Object.hasOwn(shape.own as object, f)), ...Object.values(shape.checks).flatMap((c) => CHECK_FIELDS.filter((f) => Object.hasOwn(c.fields, f)))];
  if (clash.length > 0) throw new TypeError(`the caller's own field ${JSON.stringify(clash[0])} has the name of a shared one`);
}

/** Reads a set of cases against the caller's shape, or lists every problem in it. An empty set is a problem: it would score as nothing failed. */
export function readCases<Kind extends string, Own>(value: unknown, shape: CaseShape<Kind, Own>): ReadCases<Kind, Own> {
  refuseSharedNames(shape as CaseShape<string, unknown>);
  if (!Array.isArray(value)) return { ok: false, problems: ["the set must be a list of cases"] };
  if (value.length === 0) return { ok: false, problems: ["the set holds no case"] };
  const problems: string[] = [];
  const cases: EvalCase<Kind, Own>[] = [];
  const seen = new Set<string>();
  Array.from(value).forEach((item: unknown, i) => {
    if (!isObject(item)) return void problems.push(`case number ${i + 1}: must be an object`);
    const { id, kind, checks } = item;
    if (!isCaseId(id)) return void problems.push(`case number ${i + 1}: id must be short lower-case words, digits and hyphens`);
    const say = (found: readonly string[]) => problems.push(...found.map((p) => `case ${id}: ${p}`));
    if (seen.has(id)) say(["the id is used more than once"]);
    seen.add(id);
    const own = closed(item, CASE_FIELDS, shape.own);
    say(own.problems);
    const known = shape.kinds.find((k) => k === kind);
    if (known === undefined) say([`kind must be one of ${shape.kinds.join(", ")}`]);
    const read = Array.isArray(checks) ? Array.from(checks).map((c: unknown, n) => readCheck(c, n + 1, shape.checks)) : [];
    if (read.length === 0) say(["names no check"]);
    say(read.flatMap((r) => r.problems));
    if (known !== undefined) cases.push({ id, kind: known, checks: read.flatMap((r) => (r.check === null ? [] : [r.check])), own: own.read });
  });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, cases };
}
