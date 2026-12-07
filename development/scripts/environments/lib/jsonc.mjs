// A strict JSONC reader for wrangler.jsonc (INFRA-0003).
// Accepts JSON plus `//` and `/* */` comments and trailing commas, nothing
// more. Refuses duplicate keys at any depth (JSON.parse keeps the last one,
// so `"workers_dev": false, ..., "workers_dev": true` would pass a naive check
// while Wrangler might read either), a byte order mark, anything after the
// value, and every non-JSON value (single quotes, NaN, hex, bare words).
// Objects have no prototype, so a `__proto__` key is just a key.
//
// readJsonc(text) -> { ok: true, value } | { ok: false, error, line }

const MAX_DEPTH = 64;

class ReadError extends Error {
  constructor(message, pos) {
    super(message);
    this.pos = pos;
  }
}

export function readJsonc(text) {
  if (typeof text !== "string") return { ok: false, error: "not text", line: 1 };
  if (text.startsWith("﻿")) return { ok: false, error: "starts with a BOM", line: 1 };
  const r = new Reader(text);
  try {
    r.skip();
    const value = r.value(0);
    r.skip();
    if (r.pos < text.length) throw new ReadError("unexpected text after the value", r.pos);
    return { ok: true, value };
  } catch (e) {
    if (!(e instanceof ReadError)) throw e;
    return { ok: false, error: e.message, line: lineOf(text, e.pos) };
  }
}

function lineOf(text, pos) {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

class Reader {
  constructor(text) {
    this.t = text;
    this.pos = 0;
  }

  // Whitespace and comments.
  skip() {
    const t = this.t;
    for (;;) {
      const c = t[this.pos];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        this.pos++;
      } else if (c === "/" && t[this.pos + 1] === "/") {
        while (this.pos < t.length && t[this.pos] !== "\n") this.pos++;
      } else if (c === "/" && t[this.pos + 1] === "*") {
        const end = t.indexOf("*/", this.pos + 2);
        if (end < 0) throw new ReadError("unterminated comment", this.pos);
        this.pos = end + 2;
      } else {
        return;
      }
    }
  }

  value(depth) {
    if (depth > MAX_DEPTH) throw new ReadError("nested too deeply", this.pos);
    const c = this.t[this.pos];
    if (c === "{") return this.object(depth + 1);
    if (c === "[") return this.array(depth + 1);
    if (c === '"') return this.string();
    if (c === "-" || (c >= "0" && c <= "9")) return this.number();
    for (const [word, v] of [["true", true], ["false", false], ["null", null]]) {
      if (this.t.startsWith(word, this.pos)) {
        this.pos += word.length;
        return v;
      }
    }
    throw new ReadError(c === undefined ? "unexpected end of text" : `unexpected ${JSON.stringify(c)}`, this.pos);
  }

  object(depth) {
    const out = Object.create(null);
    const seen = new Set();
    this.pos++; // {
    this.skip();
    if (this.t[this.pos] === "}") {
      this.pos++;
      return out;
    }
    for (;;) {
      if (this.t[this.pos] !== '"') throw new ReadError("expected a quoted key", this.pos);
      const at = this.pos;
      const key = this.string();
      if (seen.has(key)) throw new ReadError(`duplicate key ${JSON.stringify(key)}`, at);
      seen.add(key);
      this.skip();
      if (this.t[this.pos] !== ":") throw new ReadError("expected ':'", this.pos);
      this.pos++;
      this.skip();
      out[key] = this.value(depth);
      this.skip();
      if (this.t[this.pos] === ",") {
        this.pos++;
        this.skip();
        if (this.t[this.pos] === "}") {
          this.pos++;
          return out;
        }
        continue;
      }
      if (this.t[this.pos] === "}") {
        this.pos++;
        return out;
      }
      throw new ReadError("expected ',' or '}'", this.pos);
    }
  }

  array(depth) {
    const out = [];
    this.pos++; // [
    this.skip();
    if (this.t[this.pos] === "]") {
      this.pos++;
      return out;
    }
    for (;;) {
      out.push(this.value(depth));
      this.skip();
      if (this.t[this.pos] === ",") {
        this.pos++;
        this.skip();
        if (this.t[this.pos] === "]") {
          this.pos++;
          return out;
        }
        continue;
      }
      if (this.t[this.pos] === "]") {
        this.pos++;
        return out;
      }
      throw new ReadError("expected ',' or ']'", this.pos);
    }
  }

  string() {
    const t = this.t;
    let i = this.pos + 1;
    for (;;) {
      const c = t[i];
      if (c === undefined) throw new ReadError("unterminated string", this.pos);
      if (c === '"') break;
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c < " ") throw new ReadError("control character in a string", i);
      i++;
    }
    const raw = t.slice(this.pos, i + 1);
    let s;
    try {
      s = JSON.parse(raw);
    } catch {
      throw new ReadError("bad string escape", this.pos);
    }
    this.pos = i + 1;
    return s;
  }

  number() {
    const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(this.t.slice(this.pos, this.pos + 64));
    if (!m) throw new ReadError("bad number", this.pos);
    const next = this.t[this.pos + m[0].length];
    if (next !== undefined && /[0-9A-Za-z_.]/.test(next)) throw new ReadError("bad number", this.pos);
    this.pos += m[0].length;
    return Number(m[0]);
  }
}
