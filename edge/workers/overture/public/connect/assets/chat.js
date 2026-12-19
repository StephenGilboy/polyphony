// @ts-check
// The chat page's script (OVT-0006, D-86). This part is the renderer: a pure
// step from a model's answer text to a node description, and a thin step that
// builds that description with createElement and text nodes only. Nothing a
// model writes becomes markup: HTML is text, an image is text, and a link is
// live only when it is https, has no credentials and sits in a place the site
// config names (D-375). The page's CSP (Trusted Types 'none') refuses every
// HTML sink anyway, and the lint rule for this folder refuses to write one.

/**
 * A place the chat may link to (D-375): a whole origin when `prefix` is
 * null, otherwise the paths at or under `prefix` on that origin.
 * @typedef {{ origin: string, prefix: string | null }} LinkPlace
 */

/**
 * @typedef {{ kind: "text", text: string }
 *   | { kind: "em", text: string }
 *   | { kind: "strong", text: string }
 *   | { kind: "code", text: string }
 *   | { kind: "link", href: string, label: string, host: string | null }} Inline
 */

/**
 * @typedef {{ kind: "para", inlines: Inline[] }
 *   | { kind: "list", ordered: boolean, items: Inline[][] }
 *   | { kind: "code", text: string }} Block
 */

/** Invisible characters, removed (Unicode TR36/TR39). */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/gu;
/** Bidirectional controls, shown as their code point so they can't reorder text. */
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/gu;
/** Either kind, for a yes/no test (no global flag, so no lastIndex state). */
const HIDDEN = /[\u200B-\u200D\u2060\uFEFF\u00AD\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u;

/**
 * Removes the invisible characters and shows each bidirectional control
 * as `[U+XXXX]`.
 * @param {string} s
 * @returns {string}
 */
export function cleanText(s) {
  return s.replace(INVISIBLE, "").replace(BIDI, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
}

/**
 * Whether a parsed URL is a place the chat may link to (D-375). The match is
 * on the parsed URL, so dot segments are already resolved and an encoded
 * slash is never a boundary.
 * @param {URL} u
 * @param {readonly LinkPlace[]} places
 * @returns {boolean}
 */
export function linkAllowed(u, places) {
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "") return false;
  return places.some((p) => {
    if (p.origin !== u.origin) return false;
    if (p.prefix === null) return true;
    const path = u.pathname;
    if (path === p.prefix) return true;
    return p.prefix.endsWith("/") ? path.startsWith(p.prefix) : path.startsWith(`${p.prefix}/`);
  });
}

/**
 * The parsed URL when `raw` may be a live link, otherwise null.
 * @param {string} raw
 * @param {readonly LinkPlace[]} places
 * @returns {URL | null}
 */
function allowedUrl(raw, places) {
  // A URL holding a hidden character is never live: what shows must be where it goes.
  if (!raw.startsWith("https://") || HIDDEN.test(raw)) return null;
  /** @type {URL} */
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  return linkAllowed(u, places) ? u : null;
}

/** Characters a bare URL in prose usually ends on that aren't part of it. */
const TRAILING = /[.,;:!?'")\]]+$/u;

/**
 * Inline Markdown: code spans, links, bare https URLs, strong and emphasis.
 * Anything else, images and HTML included, is text.
 * @param {string} s
 * @param {readonly LinkPlace[]} places
 * @returns {Inline[]}
 */
function inlines(s, places) {
  /** @type {Inline[]} */
  const out = [];
  let text = "";
  const flush = () => {
    if (text !== "") out.push({ kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    // An image is shown as its own characters, link syntax and all.
    const image = /^!\[[^\]\n]*\]\([^)\s]*\)/u.exec(rest);
    if (image) {
      text += image[0];
      i += image[0].length;
      continue;
    }
    const code = /^`([^`\n]+)`/u.exec(rest);
    if (code) {
      flush();
      out.push({ kind: "code", text: code[1] ?? "" });
      i += code[0].length;
      continue;
    }
    const md = /^\[([^\]\n]+)\]\(([^)\s]*)\)/u.exec(rest);
    if (md) {
      const label = md[1] ?? "";
      const raw = md[2] ?? "";
      const u = allowedUrl(raw, places);
      if (u) {
        flush();
        const same = label === raw || label === u.href;
        out.push({ kind: "link", href: u.href, label, host: same ? null : u.host });
      } else {
        text += md[0];
      }
      i += md[0].length;
      continue;
    }
    const bare = /^https:\/\/[^\s<>()[\]`]+/u.exec(rest);
    if (bare && (i === 0 || !/[\w/]/u.test(s[i - 1] ?? ""))) {
      const raw = bare[0].replace(TRAILING, "");
      const u = allowedUrl(raw, places);
      if (u) {
        flush();
        out.push({ kind: "link", href: u.href, label: raw, host: null });
      } else {
        text += raw;
      }
      i += raw.length;
      continue;
    }
    const strong = /^\*\*([^*\n]+)\*\*/u.exec(rest) ?? /^__([^_\n]+)__/u.exec(rest);
    if (strong) {
      flush();
      out.push({ kind: "strong", text: strong[1] ?? "" });
      i += strong[0].length;
      continue;
    }
    const em = /^\*([^*\n]+)\*/u.exec(rest) ?? (i === 0 || !/\w/u.test(s[i - 1] ?? "") ? /^_([^_\n]+)_(?!\w)/u.exec(rest) : null);
    if (em) {
      flush();
      out.push({ kind: "em", text: em[1] ?? "" });
      i += em[0].length;
      continue;
    }
    text += s[i];
    i += 1;
  }
  flush();
  return out;
}

/** A fence line: only a language word may follow it, so no text is dropped. */
const FENCE = /^ {0,3}(```|~~~)[\w+#.-]*\s*$/u;
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/u;
const NUMBERED = /^\s{0,3}\d{1,9}[.)]\s+(.*)$/u;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/u;

/**
 * A model's answer as blocks of inline nodes. Supports paragraphs, bulleted
 * and numbered lists, fenced code and headings (shown as a bold paragraph);
 * every other character is text.
 * @param {string} text the answer so far
 * @param {readonly LinkPlace[]} places where a link may point (D-375)
 * @returns {Block[]}
 */
export function parseAnswer(text, places) {
  return parseBlocks(text, places).map(cleanBlock);
}

/**
 * @param {Inline} node
 * @returns {Inline}
 */
function cleanInline(node) {
  return node.kind === "link" ? { ...node, label: cleanText(node.label) } : { ...node, text: cleanText(node.text) };
}

/**
 * Cleans every piece of text after parsing, so the visible form of a bidi
 * control can't be read as Markdown.
 * @param {Block} block
 * @returns {Block}
 */
function cleanBlock(block) {
  if (block.kind === "code") return { kind: "code", text: cleanText(block.text) };
  if (block.kind === "para") return { kind: "para", inlines: block.inlines.map(cleanInline) };
  return { kind: "list", ordered: block.ordered, items: block.items.map((item) => item.map(cleanInline)) };
}

/**
 * @param {string} text
 * @param {readonly LinkPlace[]} places
 * @returns {Block[]}
 */
function parseBlocks(text, places) {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  /** @type {Block[]} */
  const blocks = [];
  /** @type {string[]} */
  let para = [];
  /** @type {{ ordered: boolean, items: Inline[][] } | null} */
  let list = null;
  const endPara = () => {
    if (para.length > 0) blocks.push({ kind: "para", inlines: inlines(para.join(" "), places) });
    para = [];
  };
  const endList = () => {
    if (list) blocks.push({ kind: "list", ordered: list.ordered, items: list.items });
    list = null;
  };
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? "";
    const fence = FENCE.exec(line);
    if (fence) {
      endPara();
      endList();
      /** @type {string[]} */
      const body = [];
      n += 1;
      while (n < lines.length && FENCE.exec(lines[n] ?? "")?.[1] !== fence[1]) body.push(lines[n++] ?? "");
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    if (line.trim() === "") {
      endPara();
      endList();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endPara();
      endList();
      blocks.push({ kind: "para", inlines: [{ kind: "strong", text: heading[1] ?? "" }] });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      endPara();
      const ordered = numbered !== null;
      if (list && list.ordered !== ordered) endList();
      if (!list) list = { ordered, items: [] };
      list.items.push(inlines(item[1] ?? "", places));
      continue;
    }
    if (list) {
      // A line that continues the last list item.
      const last = list.items[list.items.length - 1];
      if (last) last.push({ kind: "text", text: " " }, ...inlines(line.trim(), places));
      continue;
    }
    para.push(line.trim());
  }
  endPara();
  endList();
  return blocks;
}

/**
 * The few document methods the build step uses.
 * @typedef {{
 *   createElement(tag: string): BuiltElement,
 *   createTextNode(text: string): object,
 *   createDocumentFragment(): { append(...nodes: (object | string)[]): void },
 * }} BuildDocument
 */

/**
 * @typedef {{
 *   append(...nodes: (object | string)[]): void,
 *   setAttribute(name: string, value: string): void,
 *   textContent: string | null,
 * }} BuiltElement
 */

/**
 * @param {BuildDocument} doc
 * @param {Inline} node
 * @returns {object[]}
 */
function buildInline(doc, node) {
  switch (node.kind) {
    case "text":
      return [doc.createTextNode(node.text)];
    case "em":
    case "strong":
    case "code": {
      const el = doc.createElement(node.kind);
      el.textContent = node.text;
      return [el];
    }
    case "link": {
      const a = doc.createElement("a");
      a.setAttribute("href", node.href);
      a.setAttribute("rel", "noopener noreferrer nofollow");
      a.setAttribute("referrerpolicy", "no-referrer");
      a.textContent = node.label;
      return node.host === null ? [a] : [a, doc.createTextNode(` (${node.host})`)];
    }
  }
}

/**
 * Builds the blocks with createElement and text nodes only, from a fixed
 * list of tags; nothing is parsed as HTML.
 * @param {BuildDocument} doc
 * @param {readonly Block[]} blocks
 */
export function build(doc, blocks) {
  const fragment = doc.createDocumentFragment();
  for (const block of blocks) {
    if (block.kind === "para") {
      const p = doc.createElement("p");
      for (const node of block.inlines) p.append(...buildInline(doc, node));
      fragment.append(p);
    } else if (block.kind === "list") {
      const list = doc.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = doc.createElement("li");
        for (const node of item) li.append(...buildInline(doc, node));
        list.append(li);
      }
      fragment.append(list);
    } else {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      code.textContent = block.text;
      pre.append(code);
      fragment.append(pre);
    }
  }
  return fragment;
}
