// A small reader for the HCL this repo writes (INFRA-0002): enough to find
// blocks and their top-level attributes for the gate's static checks. It
// understands strings (with ${...} templates), comments and nested braces;
// it does not evaluate anything. Files are `tofu fmt`'ed before it runs, so
// one attribute per line is a fair assumption. Pure; no dependencies.

/** Removes comments, keeping strings and line numbers intact. */
export function stripComments(text) {
  let out = "";
  let i = 0;
  let inString = false;
  let depth = 0; // ${ } depth inside a string
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (inString) {
      if (c === "\\") { out += c + (n ?? ""); i += 2; continue; }
      if (c === "$" && n === "{") { depth++; out += "${"; i += 2; continue; }
      if (c === "}" && depth > 0) { depth--; out += c; i++; continue; }
      if (c === '"' && depth === 0) inString = false;
      out += c; i++; continue;
    }
    if (c === '"') { inString = true; out += c; i++; continue; }
    if (c === "#" || (c === "/" && n === "/")) {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) { if (text[i] === "\n") out += "\n"; i++; }
      i += 2;
      continue;
    }
    out += c; i++;
  }
  return out;
}

/** Index just past the brace that closes the one at `open`. */
function matchBrace(text, open) {
  let depth = 0;
  let inString = false;
  let tpl = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") { i++; continue; }
      if (c === "$" && text[i + 1] === "{") { tpl++; i++; continue; }
      if (c === "}" && tpl > 0) { tpl--; continue; }
      if (c === '"' && tpl === 0) inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c === "{") depth++;
    if (c === "}") { depth--; if (depth === 0) return i + 1; }
  }
  throw new Error("unbalanced braces");
}

/**
 * Top-level blocks of `text` (comments already stripped): [{type, labels,
 * body, line}]. `body` is the text between the braces.
 */
export function blocks(text) {
  const out = [];
  const re = /(^|\n)[ \t]*([A-Za-z_][A-Za-z0-9_-]*)((?:[ \t]+"[^"\n]*"|[ \t]+[A-Za-z_][A-Za-z0-9_-]*)*)[ \t]*\{/g;
  let pos = 0;
  while (pos < text.length) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) break;
    const open = m.index + m[0].length - 1;
    // Only blocks at this nesting level: skip anything inside a previous one.
    const end = matchBrace(text, open);
    const labels = [...m[3].matchAll(/"([^"\n]*)"|([A-Za-z_][A-Za-z0-9_-]*)/g)].map((x) => x[1] ?? x[2]);
    const line = text.slice(0, m.index + m[1].length).split("\n").length;
    out.push({ type: m[2], labels, body: text.slice(open + 1, end - 1), line });
    pos = end;
  }
  return out;
}

/** Top-level `name = value` attributes of a block body, value as raw text. */
export function attributes(body) {
  const attrs = {};
  let depth = 0;
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (depth === 0) {
      const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.*)$/.exec(line);
      if (m) attrs[m[1]] = m[2].trim();
    }
    depth += countOutsideStrings(line, "{[(") - countOutsideStrings(line, "}])");
    if (depth < 0) depth = 0;
  }
  return attrs;
}

function countOutsideStrings(line, chars) {
  let n = 0;
  let inString = false;
  let tpl = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inString) {
      if (c === "\\") { i++; continue; }
      if (c === "$" && line[i + 1] === "{") { tpl++; i++; continue; }
      if (c === "}" && tpl > 0) { tpl--; continue; }
      if (c === '"' && tpl === 0) inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (chars.includes(c)) n++;
  }
  return n;
}

/** Every string literal in the text (comments stripped), with its line. */
export function stringLiterals(text) {
  const out = [];
  const lines = text.split("\n");
  lines.forEach((line, idx) => {
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) out.push({ value: m[1], line: idx + 1 });
  });
  return out;
}
