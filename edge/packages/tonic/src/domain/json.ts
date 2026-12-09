// A strict JSON reader (TON-0001). JSON.parse keeps the last of two equal
// keys, so the Owner could review one value while another is published; this
// reader refuses duplicate keys instead, and the keys that would touch a
// prototype, at every depth. Objects come back as Maps, so no key ever
// becomes a property of anything.

export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export type JsonObject = ReadonlyMap<string, Json>;

export type JsonError = {
  /** Where, as `a.b[2].c`. */
  readonly path: readonly (string | number)[];
  readonly rule: "malformed_json" | "too_deep" | "duplicate_key" | "forbidden_key" | "lone_surrogate";
  /** What was found there: the key, or the text at the fault. */
  readonly found: string;
};

export type JsonRead = { readonly ok: true; readonly value: Json } | { readonly ok: false; readonly error: JsonError };

/** Keys that name a prototype in JavaScript: refused anywhere, so no later code can trip on them. */
export const FORBIDDEN_KEYS: readonly string[] = ["__proto__", "constructor", "prototype"];

class Fault {
  readonly error: JsonError;
  constructor(error: JsonError) {
    this.error = error;
  }
}

const WS = new Set([" ", "\t", "\n", "\r"]);
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
/**
 * Integers only: a Profile document's one number is its schema version, so a
 * fraction or exponent (`1.0`, `1e0`) is refused rather than read as 1.
 */
const NUMBER = /-?(0|[1-9][0-9]*)(?![.eE])/y;

/** Reads `text` as one JSON value, nested at most `maxDepth` deep. */
export function readJson(text: string, maxDepth: number): JsonRead {
  let at = 0;
  const path: (string | number)[] = [];

  const fail = (rule: JsonError["rule"], found?: string): never => {
    throw new Fault({ path: [...path], rule, found: found ?? text.slice(at, at + 64) });
  };
  const skip = (): void => {
    while (WS.has(text[at] ?? "")) at++;
  };
  const expect = (c: string): void => {
    if (text[at] !== c) fail("malformed_json");
    at++;
  };

  const string = (): string => {
    expect('"');
    let out = "";
    for (;;) {
      const c = text[at];
      if (c === undefined || c < " ") fail("malformed_json");
      at++;
      if (c === '"') break;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = text[at] ?? "";
      at++;
      const simple = ESCAPES[e];
      if (simple !== undefined) {
        out += simple;
        continue;
      }
      const hex = text.slice(at, at + 4);
      if (e !== "u" || !/^[0-9a-fA-F]{4}$/.test(hex)) fail("malformed_json");
      out += String.fromCharCode(parseInt(hex, 16));
      at += 4;
    }
    if (!out.isWellFormed()) fail("lone_surrogate", out);
    return out;
  };

  const value = (depth: number): Json => {
    skip();
    const c = text[at];
    if (c === "{" || c === "[") {
      if (depth >= maxDepth) fail("too_deep");
      return c === "{" ? object(depth + 1) : array(depth + 1);
    }
    if (c === '"') return string();
    for (const [word, v] of [["true", true], ["false", false], ["null", null]] as const) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return v;
      }
    }
    NUMBER.lastIndex = at;
    const m = NUMBER.exec(text);
    if (m === null) return fail("malformed_json");
    at += m[0].length;
    return Number(m[0]);
  };

  const object = (depth: number): JsonObject => {
    expect("{");
    const out = new Map<string, Json>();
    skip();
    if (text[at] === "}") {
      at++;
      return out;
    }
    for (;;) {
      skip();
      const key = string();
      path.push(key);
      if (FORBIDDEN_KEYS.includes(key)) fail("forbidden_key", key);
      if (out.has(key)) fail("duplicate_key", key);
      skip();
      expect(":");
      out.set(key, value(depth));
      path.pop();
      skip();
      if (text[at] === "}") {
        at++;
        return out;
      }
      expect(",");
    }
  };

  const array = (depth: number): Json[] => {
    expect("[");
    const out: Json[] = [];
    skip();
    if (text[at] === "]") {
      at++;
      return out;
    }
    for (;;) {
      path.push(out.length);
      out.push(value(depth));
      path.pop();
      skip();
      if (text[at] === "]") {
        at++;
        return out;
      }
      expect(",");
    }
  };

  try {
    if (!text.isWellFormed()) return { ok: false, error: { path: [], rule: "lone_surrogate", found: "" } };
    const v = value(0);
    skip();
    if (at !== text.length) fail("malformed_json");
    return { ok: true, value: v };
  } catch (e) {
    if (e instanceof Fault) return { ok: false, error: e.error };
    throw e;
  }
}
