// parseProfileDocument (TON-0001): the one check of what may be published.
// TON-0003 runs it before signing and TON-0002 again on read: same code, so
// they can't disagree. Order: size, the strict JSON reader, the shape (closed
// at every depth, limits, text and link rules), then the item rules.
import { type Json, readJson } from "./json.ts";
import { isVagueLinkText, urlRule } from "./link.ts";
import type { ProfileDocument, Source } from "./profile.ts";
import { LINK, MAX_DEPTH, MAX_DOCUMENT_BYTES, type ObjectShape, PROFILE_SHAPE, type Shape } from "./shape.ts";
import { textRule } from "./text.ts";

export type ParseError = {
  /** Where, as `roles[2].highlights[0].text`; empty for the whole document. */
  readonly path: string;
  /** A fixed rule word. */
  readonly rule: string;
  /** At most the first 64 characters of the offending value, escaped (see escapeSample). */
  readonly sample: string;
};

export type ParseResult =
  | { readonly ok: true; readonly document: ProfileDocument; readonly canonical: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly error: ParseError };

/** How many characters of an offending value an error echoes. */
export const SAMPLE_CHARS = 64;

/**
 * `s` with every character outside printable ASCII, and the backslash, as a
 * `\u` escape, so a rejected bidi override or control can't reorder or
 * rewrite the terminal the error is shown in.
 */
export function escapeSample(s: string): string {
  let out = "";
  for (const c of s) {
    const n = c.codePointAt(0) ?? 0;
    if (c === "\\") out += "\\\\";
    else if (n >= 0x20 && n <= 0x7e) out += c;
    else if (n <= 0xffff) out += `\\u${n.toString(16).padStart(4, "0")}`;
    else out += `\\u{${n.toString(16)}}`;
  }
  return out;
}

function sampleOf(found: string): string {
  return escapeSample([...found].slice(0, SAMPLE_CHARS).join(""));
}

function pathString(path: readonly (string | number)[]): string {
  let out = "";
  for (const p of path) out += typeof p === "number" ? `[${p}]` : out === "" ? escapeSample(p) : `.${escapeSample(p)}`;
  return out;
}

class Rejected {
  readonly error: ParseError;
  constructor(path: readonly (string | number)[], rule: string, found: string) {
    this.error = { path: pathString(path), rule, sample: sampleOf(found) };
  }
}

function reject(path: readonly (string | number)[], rule: string, found: string): never {
  throw new Rejected(path, rule, found);
}

function describe(v: Json): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (v instanceof Map) return "object";
  return typeof v === "string" ? v : String(v);
}

const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

function isRealDate(s: string): boolean {
  const m = DATE.exec(s);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function str(v: Json, path: readonly (string | number)[]): string {
  if (typeof v !== "string") reject(path, "wrong_type", describe(v));
  return v;
}

/** The value `v` as `shape` describes it, frozen, or a rejection. Keys come from the shape, never from the input. */
function convert(shape: Shape, v: Json, path: (string | number)[]): unknown {
  switch (shape.kind) {
    case "text": {
      const s = str(v, path);
      const rule = textRule(s, shape.max);
      if (rule !== null) reject(path, rule, s);
      return s;
    }
    case "url": {
      const s = str(v, path);
      const rule = urlRule(s);
      if (rule !== null) reject(path, rule, s);
      return s;
    }
    case "month": {
      const s = str(v, path);
      if (!MONTH.test(s)) reject(path, "bad_month", s);
      return s;
    }
    case "date": {
      const s = str(v, path);
      if (!isRealDate(s)) reject(path, "bad_date", s);
      return s;
    }
    case "one":
      if (v !== 1) reject(path, "wrong_value", describe(v));
      return 1;
    case "boolean":
      if (typeof v !== "boolean") reject(path, "wrong_type", describe(v));
      return v;
    case "list": {
      if (!Array.isArray(v)) reject(path, "wrong_type", describe(v));
      const list = v as readonly Json[];
      if (list.length > shape.max) reject(path, "too_many", `${list.length} items`);
      if (shape.nonEmpty !== undefined && list.length === 0) reject(path.slice(0, -1), shape.nonEmpty, "");
      return Object.freeze(list.map((item, i) => convert(shape.of, item, [...path, i])));
    }
    case "object":
      return object(shape, v, path, new Set());
    case "tagged": {
      if (!(v instanceof Map)) reject(path, "wrong_type", describe(v));
      const obj = v as ReadonlyMap<string, Json>;
      const tag = obj.get(shape.tag);
      if (tag === undefined) reject([...path, shape.tag], "missing_field", "");
      const name = str(tag, [...path, shape.tag]);
      const variant = Object.hasOwn(shape.variants, name) ? shape.variants[name] : undefined;
      if (variant === undefined) reject([...path, shape.tag], "unknown_kind", name);
      const out = object(variant, obj, path, new Set([shape.tag])) as Record<string, unknown>;
      return Object.freeze({ [shape.tag]: name, ...out });
    }
  }
}

function object(shape: ObjectShape, v: Json, path: (string | number)[], skip: ReadonlySet<string>): unknown {
  if (!(v instanceof Map)) reject(path, "wrong_type", describe(v));
  const obj = v as ReadonlyMap<string, Json>;
  for (const key of obj.keys()) {
    if (!skip.has(key) && !Object.hasOwn(shape.fields, key)) reject([...path, key], "unknown_field", key);
  }
  const out: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(shape.fields)) {
    const value = obj.get(name);
    if (value === undefined) {
      if (field.optional !== true) reject([...path, name], "missing_field", "");
      continue;
    }
    out[name] = convert(field.shape, value, [...path, name]);
  }
  if (shape === LINK) {
    const label = out["label"] as string;
    if (isVagueLinkText(label, out["url"] as string)) reject([...path, "label"], "vague_link_text", label);
  }
  return Object.freeze(out);
}

function needsPublic(sources: readonly Source[], path: (string | number)[]): void {
  if (!sources.some((s) => s.kind === "public")) reject(path, "needs_public_source", "");
}

/** D-50's item rules, on the converted document. */
function itemRules(doc: ProfileDocument): void {
  doc.roles.forEach((role, i) => {
    needsPublic(role.sources, ["roles", i]);
    if (role.end !== undefined && role.end < role.start) reject(["roles", i, "end"], "end_before_start", role.end);
  });
  doc.skills.forEach((group, i) => needsPublic(group.sources, ["skills", i]));
  doc.projects.forEach((project, i) => needsPublic(project.sources, ["projects", i]));
  doc.review_findings.forEach((finding, i) => {
    finding.sources.forEach((s, j) => {
      if (s.kind !== "agent_review") reject(["review_findings", i, "sources", j, "kind"], "not_agent_review", s.kind);
    });
  });
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    const rec = v as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * The canonical bytes of a parsed document: UTF-8 of the document with keys
 * sorted by UTF-16 code unit and no white space (RFC 8785's rules; the
 * document holds only strings, booleans and the integer 1).
 */
export function canonicalBytes(doc: ProfileDocument): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(canonicalJson(doc));
}

/** Parses and checks a Profile document. */
export function parseProfileDocument(json: string): ParseResult {
  try {
    if (typeof json !== "string") reject([], "wrong_type", "");
    if (!json.isWellFormed()) reject([], "lone_surrogate", "");
    if (new TextEncoder().encode(json).length > MAX_DOCUMENT_BYTES) reject([], "too_large", "");
    const read = readJson(json, MAX_DEPTH);
    if (!read.ok) reject(read.error.path, read.error.rule, read.error.found);
    const doc = convert(PROFILE_SHAPE, read.value, []) as ProfileDocument;
    itemRules(doc);
    return { ok: true, document: doc, canonical: canonicalBytes(doc) };
  } catch (e) {
    if (e instanceof Rejected) return { ok: false, error: e.error };
    throw e;
  }
}
