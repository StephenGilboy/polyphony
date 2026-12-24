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
 * @typedef {{ origin: string, prefix: string | null, exact?: boolean }} LinkPlace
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

/** Bidirectional controls, shown as their code point so they can't reorder text. */
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/gu;
/** Every other invisible character (Unicode's Default_Ignorable_Code_Point: zero-width, invisible operators, variation selectors, tag characters), removed (TR36/TR39). Run after BIDI, which takes the bidi controls first. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
/** Either kind, for a yes/no test (no global flag, so no lastIndex state); every bidi control is default-ignorable too. */
const HIDDEN = /\p{Default_Ignorable_Code_Point}/u;

/**
 * Removes the invisible characters and shows each bidirectional control
 * as `[U+XXXX]`.
 * @param {string} s
 * @returns {string}
 */
export function cleanText(s) {
  return s.replace(BIDI, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`).replace(INVISIBLE, "");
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
    // An empty prefix names no page: never read it as the whole origin (FU-784).
    if (p.prefix === "") return false;
    const path = u.pathname;
    if (path === p.prefix) return true;
    // FU-784: an exact place (a foreign origin's root) is that one page.
    if (p.exact === true) return false;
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

/**
 * Whether a link's label reads as pointing at the link's real host: the
 * label is a URL whose host, as a reader sees it (everything between
 * `https://` and the first `/`, `?` or `#`, a backslash and a port
 * included), is the parsed host. Otherwise the real host shows beside it.
 * @param {string} label
 * @param {URL} u
 * @returns {boolean}
 */
function labelShowsHost(label, u) {
  const m = /^https?:\/\/([^/?#\s]*)/iu.exec(label);
  return m !== null && (m[1] ?? "").toLowerCase() === u.host.toLowerCase();
}

/** Longest link label, link target and image title the renderer reads as Markdown; longer runs are text. Bounds keep each parse linear in the answer's length (the page re-parses the answer on every chunk). */
const LABEL_MAX = 500;
const URL_MAX = 2048;
const IMAGE = new RegExp(`^!\\[[^\\]\\n]{0,${LABEL_MAX}}\\]\\([^)\\s]{0,${URL_MAX}}(?:\\s+"[^"\\n]{0,${LABEL_MAX}}")?\\)`, "u");
const LINK = new RegExp(`^\\[([^\\]\\n]{1,${LABEL_MAX}})\\]\\(([^)\\s]{0,${URL_MAX}})\\)`, "u");
const BARE = new RegExp(`^https:\\/\\/[^\\s<>()[\\]\`]{1,${URL_MAX}}`, "u");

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
    const image = IMAGE.exec(rest);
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
    const md = LINK.exec(rest);
    if (md) {
      const label = md[1] ?? "";
      const raw = md[2] ?? "";
      const u = allowedUrl(raw, places);
      if (u) {
        flush();
        out.push({ kind: "link", href: u.href, label, host: labelShowsHost(label, u) ? null : u.host });
      } else {
        text += md[0];
      }
      i += md[0].length;
      continue;
    }
    const bare = BARE.exec(rest);
    if (bare && (i === 0 || !/[\w/]/u.test(s[i - 1] ?? ""))) {
      const raw = bare[0].replace(TRAILING, "");
      const u = allowedUrl(raw, places);
      if (u) {
        flush();
        out.push({ kind: "link", href: u.href, label: raw, host: labelShowsHost(raw, u) ? null : u.host });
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
 *   replaceChildren(...nodes: (object | string)[]): void,
 *   setAttribute(name: string, value: string): void,
 *   remove(): void,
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

// ---------------------------------------------------------------------------
// The conversation (PR 3): the stream reader, the announcer and the
// controller. History lives in a variable of `start` only: nothing is
// written to localStorage, sessionStorage or a cookie by this script (the
// session cookie is the service's, HttpOnly).

/**
 * One event of the turn's stream (OVT-0005's sse.ts): a Tool being called,
 * a chunk of the answer, the end, or a refusal.
 * @typedef {{ kind: "tool", tool: string }
 *   | { kind: "text", text: string }
 *   | { kind: "done" }
 *   | { kind: "error", code: string, message: string | null }} ChatEvent
 */

/** The event a malformed stream ends on: the service's own `failed` refusal, its words from the page. */
const BROKEN = /** @type {ChatEvent} */ ({ kind: "error", code: "failed", message: null });

/**
 * One event from its kind and its data line, or null for a kind this page
 * doesn't know (ignored). Data that isn't the JSON the service sends ends the
 * turn as failed.
 * @param {string} kind
 * @param {string} data
 * @returns {ChatEvent | null}
 */
function eventOf(kind, data) {
  if (!["tool", "text", "done", "error"].includes(kind)) return null;
  /** @type {unknown} */
  let v;
  try {
    v = JSON.parse(data);
  } catch {
    return BROKEN;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return BROKEN;
  const o = /** @type {Record<string, unknown>} */ (v);
  if (kind === "tool") return typeof o["tool"] === "string" ? { kind: "tool", tool: o["tool"] } : BROKEN;
  if (kind === "text") return typeof o["text"] === "string" ? { kind: "text", text: o["text"] } : BROKEN;
  if (kind === "done") return { kind: "done" };
  return typeof o["error"] === "string" ? { kind: "error", code: o["error"], message: typeof o["message"] === "string" ? o["message"] : null } : BROKEN;
}

/**
 * A Server-Sent Events reader over chunks of text: `push` returns the events
 * each chunk completes, whatever the chunk boundaries; `end` returns what an
 * unfinished stream leaves (a turn that ends without `done` or `error` is
 * failed). LF, CRLF and CR all end a line.
 * @returns {{ push(chunk: string): ChatEvent[], end(): ChatEvent[] }}
 */
export function sseReader() {
  let buffer = "";
  let kind = "message";
  /** @type {string[]} */
  let data = [];
  let finished = false;
  /** @param {string} line @param {ChatEvent[]} out */
  const line = (line, out) => {
    if (line === "") {
      if (data.length > 0) {
        const e = eventOf(kind, data.join("\n"));
        if (e) {
          out.push(e);
          if (e.kind === "done" || e.kind === "error") finished = true;
        }
      }
      kind = "message";
      data = [];
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /u, "");
    if (field === "event") kind = value;
    else if (field === "data") data.push(value);
  };
  return {
    push(chunk) {
      /** @type {ChatEvent[]} */
      const out = [];
      if (finished) return out;
      buffer += chunk;
      // A CR at the very end may be the first half of a CRLF: keep it for the next chunk.
      const lines = buffer.split(/\r\n|\r(?!$)|\n/u);
      buffer = lines.pop() ?? "";
      for (const l of lines) {
        line(l, out);
        if (finished) break;
      }
      return out;
    },
    end() {
      if (finished) return [];
      /** @type {ChatEvent[]} */
      const out = [];
      if (buffer !== "") line(buffer.replace(/\r$/u, ""), out);
      buffer = "";
      if (!finished) line("", out);
      if (!finished) out.push(BROKEN);
      finished = true;
      return out;
    },
  };
}

/**
 * The events of a response body, as they arrive.
 * @param {ReadableStream<Uint8Array>} body
 * @returns {AsyncGenerator<ChatEvent>}
 */
export async function* readEvents(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const sse = sseReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const e of sse.push(decoder.decode(value, { stream: true }))) yield e;
  }
  for (const e of sse.push(decoder.decode())) yield e;
  for (const e of sse.end()) yield e;
}

/**
 * The clock the announcer waits on; the page passes the window's.
 * @typedef {{ now(): number, setTimeout(f: () => void, ms: number): unknown }} Clock
 */

/** The least time between two announcements (D-122). */
export const ANNOUNCE_MS = 1000;

/** How long the region stays empty before the same text is said again, so it really changes. */
export const REFILL_MS = 50;

/**
 * A polite status region's voice (D-122): each thing is its own update, in
 * order, never more than one a second; what arrives sooner waits its turn
 * (FU-198: the a11y suite hears each Tool line and paragraph once, never a
 * run of them joined into one). The same text twice in a row is cleared,
 * then set again a moment later, so a reader hears it again.
 * @param {{ textContent: string | null }} region
 * @param {Clock} clock
 * @returns {{ say(text: string): void, clear(): void }}
 */
export function announcer(region, clock) {
  let last = -Infinity;
  /** @type {string[]} */
  const queued = [];
  let waiting = false;
  /** Counts clears, so a refill that was on its way when the region was cleared stays away. */
  let clears = 0;
  const next = () => {
    waiting = false;
    const text = queued.shift();
    if (text === undefined) return;
    if (region.textContent === text) {
      region.textContent = "";
      const at = clears;
      clock.setTimeout(() => {
        if (at === clears) region.textContent = text;
      }, REFILL_MS);
    } else region.textContent = text;
    last = clock.now();
    if (queued.length > 0) {
      waiting = true;
      clock.setTimeout(next, ANNOUNCE_MS);
    }
  };
  return {
    say(text) {
      queued.push(text);
      if (waiting) return;
      const wait = last + ANNOUNCE_MS - clock.now();
      if (wait <= 0) next();
      else {
        waiting = true;
        clock.setTimeout(next, wait);
      }
    },
    /** Takes back what is said and what waits: a refused turn leaves no "Answering" for someone reading on. */
    clear() {
      clears++;
      queued.length = 0;
      region.textContent = "";
    },
  };
}

/**
 * What a block says aloud: its text, without Markdown.
 * @param {Block} block
 * @returns {string}
 */
function spoken(block) {
  /** @param {Inline[]} xs */
  const line = (xs) => xs.map((n) => (n.kind === "link" ? n.label : n.text)).join("");
  if (block.kind === "para") return line(block.inlines);
  if (block.kind === "list") return block.items.map(line).join(". ");
  return block.text;
}

/**
 * Which paragraphs of a streaming answer to announce (D-122): each block once,
 * when the next one starts or the answer ends, never a partial sentence.
 * @returns {{ update(blocks: readonly Block[]): string[], finish(blocks: readonly Block[]): string[] }}
 */
export function paragraphs() {
  let said = 0;
  /** @param {readonly Block[]} blocks @param {number} upTo */
  const take = (blocks, upTo) => {
    const out = blocks.slice(said, upTo).map(spoken).filter((s) => s.trim() !== "");
    said = Math.max(said, upTo);
    return out;
  };
  return {
    update: (blocks) => take(blocks, blocks.length - 1),
    finish: (blocks) => take(blocks, blocks.length),
  };
}

/**
 * The page's elements as the controller uses them. Overture's tsconfig has
 * no DOM library (its Workers code must not reach for one), so these are the
 * few members used, typed by hand; the browser spec (FU-769) checks them
 * against the real DOM.
 * @typedef {{
 *   hidden: boolean,
 *   textContent: string | null,
 *   value: string,
 *   disabled: boolean,
 *   dataset: Record<string, string | undefined>,
 *   ownerDocument: unknown,
 *   getAttribute(name: string): string | null,
 *   setAttribute(name: string, value: string): void,
 *   addEventListener(type: string, listener: (event: { preventDefault(): void }) => void): void,
 *   append(...nodes: (object | string)[]): void,
 *   replaceChildren(...nodes: (object | string)[]): void,
 *   remove(): void,
 *   focus(): void,
 *   scrollIntoView?(options: { block: string, inline: string }): void,
 *   querySelectorAll(selectors: string): Iterable<PageElement>,
 * }} PageElement
 */

/**
 * @typedef {BuildDocument & {
 *   getElementById(id: string): PageElement | null,
 *   activeElement: unknown,
 * }} PageDocument
 */

/**
 * Turnstile's explicit-render API, as the page uses it.
 * @typedef {{
 *   render(container: PageElement, options: Record<string, unknown>): string,
 *   execute(widget: string): void,
 *   reset(widget: string): void,
 * }} Turnstile
 */

/**
 * @typedef {{
 *   fetch(url: string, init: Record<string, unknown>): Promise<{ ok: boolean, status: number, headers: { get(name: string): string | null }, json(): Promise<unknown>, body: ReadableStream<Uint8Array> | null }>,
 *   setTimeout(f: () => void, ms: number): unknown,
 *   AbortController: new () => { signal: unknown, abort(): void },
 *   turnstile?: Turnstile,
 * }} PageWindow
 */

/** What the answer's place says while the human check runs, before the visitor's part of it (if any) shows. */
const CHECKING = "Checking you're human";
/** What it says once the check needs the visitor: the widget shows between the question box and Send. */
const CHECK_NEEDED = "Checking you're human. Complete the check below the question box.";
/** An unsolved check ran out of time (D-123: say what happened, keep what was typed). */
const CHECK_TIMED_OUT = "The check that you're human ran out of time. Press Send to try again.";
/** Send, pressed while the last question is still being checked or answered. */
const WAITING = "Still working on your last question.";
const WAITING_TYPED = `${WAITING} Send this one when it's done.`;
/** A check that passes sooner than this is never spoken: "Answering" is then the first thing heard (D-122). */
const CHECK_SPOKEN_MS = 1000;
/** How long the first Send waits for Turnstile's script to load. */
const TURNSTILE_WAIT_MS = 10_000;
/** The most history entries the service takes (OVT-0005's HISTORY_ENTRIES_MAX). */
const HISTORY_MAX = 200;

/**
 * The newest history entries within the service's limits (OVT-0005's
 * trimHistory: at most `turns` entries and `chars` code points, oldest
 * dropped first), so a long chat never outgrows the request the service
 * reads.
 * @param {readonly { role: "user" | "assistant", content: string }[]} history
 * @param {number} turns
 * @param {number} chars
 */
export function sendable(history, turns, chars) {
  /** @type {{ role: "user" | "assistant", content: string }[]} */
  const kept = [];
  let total = 0;
  for (let i = history.length - 1; i >= 0 && kept.length < turns; i--) {
    const e = history[i];
    if (!e) break;
    total += Array.from(e.content).length;
    if (total > chars) break;
    kept.push(e);
  }
  return kept.reverse();
}

/**
 * @param {string | null} raw
 * @param {unknown} fallback
 * @returns {unknown}
 */
function json(raw, fallback) {
  try {
    return JSON.parse(raw ?? "");
  } catch {
    return fallback;
  }
}

/**
 * Runs the chat on the page: shows the form, and for each question checks
 * you're human once (Turnstile), then streams the answer into the
 * conversation. Returns false when the page has no chat panel.
 * @param {PageDocument} doc
 * @param {PageWindow} win
 * @param {Clock} clock
 * @returns {boolean}
 */
export function start(doc, win, clock) {
  const panel = doc.getElementById("chat-panel");
  const form = doc.getElementById("chat-form");
  const question = doc.getElementById("chat-question");
  const select = doc.getElementById("chat-model");
  const turns = doc.getElementById("chat-turns");
  const empty = doc.getElementById("chat-empty");
  const status = doc.getElementById("chat-status");
  const alert = doc.getElementById("chat-alert");
  const stop = doc.getElementById("chat-stop");
  const box = doc.getElementById("chat-turnstile");
  const examples = doc.getElementById("chat-examples");
  if (!panel || !form || !question || !select || !turns || !empty || !status || !alert || !stop || !box || !examples) return false;

  const models = /** @type {{ id: string, label: string }[]} */ (json(panel.getAttribute("data-models"), []));
  const places = /** @type {LinkPlace[]} */ (json(panel.getAttribute("data-link-places"), []));
  const phrases = /** @type {Record<string, string>} */ (json(panel.getAttribute("data-tool-phrases"), {}));
  const refusals = /** @type {Record<"failed" | "human" | "model" | "too_long", string>} */ (json(panel.getAttribute("data-refusals"), {}));
  const sitekey = panel.getAttribute("data-sitekey") ?? "";
  const messageChars = Number(panel.getAttribute("data-message-chars"));
  const historyTurns = Math.min(HISTORY_MAX, Number(panel.getAttribute("data-history-turns")) || 0);
  const historyChars = Number(panel.getAttribute("data-history-chars")) || 0;
  const phraseOf = (/** @type {string} */ tool) => (Object.hasOwn(phrases, tool) ? (phrases[tool] ?? "Used a tool") : "Used a tool");

  const voice = announcer(status, clock);
  /** @type {{ role: "user" | "assistant", content: string }[]} */
  const history = [];
  let session = false;
  let busy = false;
  /** The turns kept in the conversation. */
  let answers = 0;
  /** @type {string | null} */
  let widget = null;
  /** @typedef {{ token: string } | { failed: "check" | "timeout" }} Checked */
  /** @type {((checked: Checked) => void) | null} */
  let pending = null;
  /** Ends the wait for the human check, if one is on. @param {Checked} checked */
  const settle = (checked) => {
    const p = pending;
    pending = null;
    p?.(checked);
  };
  /** Says that the check now needs the visitor. @type {(() => void) | null} */
  let needed = null;
  /** @type {{ signal: unknown, abort(): void } | null} */
  let controller = null;

  /** Says a refusal once, in the alert region. @param {string} message */
  const refuse = (message) => {
    alert.textContent = message;
  };

  form.hidden = false;
  examples.hidden = false;
  // A focused question box is shown whole: WebKit reveals only the caret's
  // line, leaving the rest of the box off screen at phone width.
  question.addEventListener("focus", () => question.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
  for (const b of examples.querySelectorAll("button[data-fill]")) {
    b.addEventListener("click", () => {
      question.value = b.dataset["fill"] ?? "";
      question.focus();
    });
  }
  let stopping = false;
  stop.addEventListener("click", () => {
    stopping = controller !== null;
    controller?.abort();
    settle({ failed: "check" });
  });

  /** @returns {Promise<Turnstile | null>} */
  const turnstileReady = async () => {
    for (let waited = 0; !win.turnstile && !stopping && waited < TURNSTILE_WAIT_MS; waited += 100) await new Promise((r) => clock.setTimeout(() => r(undefined), 100));
    return win.turnstile ?? null;
  };

  /** A fresh Turnstile token, or why there is none. @returns {Promise<Checked>} */
  const check = async () => {
    const ts = await turnstileReady();
    if (!ts || stopping) return { failed: "check" };
    /** @type {Promise<Checked>} */
    const answer = new Promise((resolve) => {
      pending = resolve;
    });
    if (widget === null) {
      widget = ts.render(box, {
        sitekey,
        // The action production's check requires (CHAT_TURNSTILE_ACTION): without it every real pass is refused (FU-893).
        action: "chat",
        execution: "execute",
        appearance: "interaction-only",
        callback: (/** @type {string} */ t) => settle({ token: t }),
        "error-callback": () => settle({ failed: "check" }),
        "expired-callback": () => settle({ failed: "check" }),
        // A browser Turnstile doesn't support: say so (the human refusal points to connecting an agent) rather than wait forever.
        "unsupported-callback": () => settle({ failed: "check" }),
        "before-interactive-callback": () => needed?.(),
        // An unsolved check gives up after about two minutes and, rendered to run on execute, never runs again by itself (seen with the real widget, 2026-12-23): without this the page would wait for good. The reset below clears it for the next Send.
        "timeout-callback": () => settle({ failed: "timeout" }),
      });
    }
    ts.execute(widget);
    const checked = await answer;
    ts.reset(widget);
    return checked;
  };

  /** The service's refusal from a response that isn't ok. */
  const refusalOf = async (/** @type {{ json(): Promise<unknown> }} */ res) => {
    const body = await res.json().catch(() => null);
    const o = body !== null && typeof body === "object" ? /** @type {Record<string, unknown>} */ (body) : {};
    return { code: typeof o["error"] === "string" ? o["error"] : "failed", message: typeof o["message"] === "string" ? o["message"] : refusals.failed };
  };

  const post = (/** @type {string} */ url, /** @type {unknown} */ body, /** @type {unknown} */ signal) =>
    win.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", ...(signal ? { signal } : {}) });

  /**
   * Checks you're human and opens a session, saying so in the answer's place.
   * @param {Shown["working"]} working
   * @param {unknown} signal
   * @returns {Promise<boolean>}
   */
  const openSession = async (working, signal) => {
    let spoken = false;
    let over = false;
    /** @param {string} text */
    const say = (text) => {
      spoken = true;
      voice.say(text);
    };
    needed = () => {
      working.textContent = CHECK_NEEDED;
      say(CHECK_NEEDED);
    };
    clock.setTimeout(() => {
      if (!spoken && !over) say(CHECKING);
    }, CHECK_SPOKEN_MS);
    try {
      const checked = await check();
      if (stopping) return false;
      if ("failed" in checked) {
        refuse(checked.failed === "timeout" ? CHECK_TIMED_OUT : refusals.human);
        return false;
      }
      working.textContent = `${CHECKING}...`;
      const res = await post("/chat/session", { turnstile: checked.token }, signal);
      if (res.ok) return (session = true);
      refuse((await refusalOf(res)).message);
      return false;
    } finally {
      over = true;
      needed = null;
    }
  };

  /** @param {string} text @param {"h3"} tag */
  const heading = (text, tag) => {
    const h = doc.createElement(tag);
    h.textContent = text;
    return h;
  };

  /**
   * The turn as it shows from Send: the question, and an answer that says in
   * words (D-122 bans anything that moves) what the page is doing until its
   * first text, an error or Stop: checking you're human, then answering
   * (FU-831, FU-966).
   * @param {string} label
   * @param {string} message
   */
  const show = (label, message) => {
    const li = doc.createElement("li");
    const asked = doc.createElement("article");
    const said = doc.createElement("p");
    said.textContent = message;
    asked.append(heading("You asked", "h3"), said);
    const answered = doc.createElement("article");
    answered.setAttribute("aria-busy", "true");
    const tools = doc.createElement("p");
    tools.setAttribute("class", "tools");
    const working = doc.createElement("p");
    working.setAttribute("class", "working");
    working.textContent = `${CHECKING}...`;
    const answer = doc.createElement("div");
    answer.setAttribute("class", "answer");
    answered.append(heading(`Answer from ${label}`, "h3"), tools, working, answer);
    li.append(asked, answered);
    turns.append(li);
    empty.hidden = true;
    question.value = "";
    return { li, answered, tools, working, answer };
  };

  /** @typedef {ReturnType<typeof show>} Shown */

  /** Ends an answer's place with a line of the page's own. @param {Shown["answered"]} answered @param {string} text */
  const note = (answered, text) => {
    const p = doc.createElement("p");
    p.textContent = text;
    answered.append(p);
  };

  /**
   * One turn: "complete"; "partial" when it ended early but had begun (or was
   * stopped), so it stays in the conversation; "refused" when nothing began.
   * @param {string} model
   * @param {string} message
   * @param {Shown} shown
   * @param {unknown} signal
   * @returns {Promise<"complete" | "partial" | "refused">}
   */
  const turn = async (model, message, { answered, tools, working, answer }, signal) => {
    working.textContent = "Answering...";
    voice.say("Answering");
    const paras = paragraphs();
    /** @type {string[]} */
    const used = [];
    let text = "";
    /** @type {Block[]} */
    let blocks = [];
    let ended = false;
    /** @type {"complete" | "partial" | "refused"} */
    let outcome = "refused";
    try {
      const res = await post("/chat/turn", { model, message, history: sendable(history, historyTurns, historyChars) }, signal);
      if (!res.ok || res.body === null) {
        const r = res.ok ? { code: "failed", message: refusals.failed } : await refusalOf(res);
        if (r.code === "session") session = false;
        refuse(r.message);
        return outcome;
      }
      outcome = "partial";
      for await (const e of readEvents(res.body)) {
        if (e.kind === "tool") {
          const phrase = phraseOf(e.tool);
          used.push(phrase);
          tools.textContent = used.join("; ");
          voice.say(phrase);
        } else if (e.kind === "text") {
          text += e.text;
          working.remove();
          blocks = parseAnswer(text, places);
          answer.replaceChildren(build(doc, blocks));
          for (const p of paras.update(blocks)) voice.say(p);
        } else if (e.kind === "done") {
          for (const p of paras.finish(blocks)) voice.say(p);
          voice.say("Answer complete");
          history.push({ role: "user", content: message }, { role: "assistant", content: text });
          history.splice(0, Math.max(0, history.length - HISTORY_MAX));
          ended = true;
          outcome = "complete";
        } else {
          if (e.code === "session") session = false;
          if (text === "") voice.clear();
          refuse(e.message ?? refusals.failed);
          ended = true;
        }
      }
    } catch {
      if (!ended && stopping) {
        note(answered, "Stopped.");
        voice.say("Stopped");
        outcome = "partial";
      } else if (!ended) {
        if (text === "") voice.clear();
        refuse(refusals.failed);
      }
    } finally {
      working.remove();
      answered.setAttribute("aria-busy", "false");
    }
    return outcome;
  };

  /** Send, pressed while a question is under way: say why nothing is sent. What was typed stays in the box. */
  const wait = () => refuse(question.value.trim() === "" ? WAITING : WAITING_TYPED);

  // Send emptied the box, so pressing it again fails the box's own "required"
  // check and no submit comes: say why here too, in place of the browser's
  // "fill out this field".
  question.addEventListener("invalid", (event) => {
    if (!busy) return;
    event.preventDefault();
    question.focus();
    wait();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // Sending keeps focus in the question box, even when Send was pressed (acceptance 10).
    question.focus();
    if (busy) return wait();
    const message = question.value;
    const model = select.value;
    const label = models.find((m) => m.id === model)?.label;
    alert.textContent = "";
    if (label === undefined) return refuse(refusals.model);
    const n = Array.from(message).length;
    if (message.trim() === "") return;
    if (n > messageChars) return refuse(refusals.too_long);
    busy = true;
    const running = new win.AbortController();
    controller = running;
    stopping = false;
    stop.hidden = false;
    void (async () => {
      const shown = show(label, message);
      /** @type {"complete" | "partial" | "refused"} */
      let outcome = "refused";
      try {
        if (session || (await openSession(shown.working, running.signal))) outcome = await turn(model, message, shown, running.signal);
      } catch {
        if (!stopping) refuse(refusals.failed);
      } finally {
        // The wait is over; a refusal said since then stays.
        if (alert.textContent === WAITING || alert.textContent === WAITING_TYPED) alert.textContent = "";
        if (doc.activeElement === stop) question.focus();
        stop.hidden = true;
        controller = null;
        if (outcome === "refused") {
          voice.clear();
          if (stopping) voice.say("Stopped");
          if (question.value === "" || question.value === message) {
            shown.li.remove();
            empty.hidden = answers > 0;
          } else {
            // Something else is in the box by now: the question stays on the page, or its words would be lost (D-123).
            shown.working.remove();
            shown.answered.setAttribute("aria-busy", "false");
            note(shown.answered, stopping ? "Stopped." : "Not answered.");
            answers++;
          }
        } else answers++;
        // A question that wasn't answered stays, so it can be sent again.
        if (outcome !== "complete" && question.value === "") question.value = message;
        busy = false;
      }
    })();
  });
  return true;
}

{
  const g = /** @type {{ document?: PageDocument, window?: PageWindow }} */ (/** @type {unknown} */ (globalThis));
  if (g.document && g.window) {
    const w = g.window;
    start(g.document, w, { now: () => Date.now(), setTimeout: (f, ms) => w.setTimeout(f, ms) });
  }
}
