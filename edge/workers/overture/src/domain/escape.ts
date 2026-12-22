// Escaping for the two renderers (security 2). Pure. Everything from config
// passes through one of these; only an https link is ever live.

const HTML: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text for an HTML element's content. */
export function html(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML[c] ?? c);
}

/** Text for a double-quoted HTML attribute value. */
export function attr(text: string): string {
  return html(text);
}

/** Where a bare address starts, for readers with GitHub's extension: they make `https://…` and `www.…` in plain text a link. */
const BARE = /:(?=\/\/)|(?<=www)\./gi;

/**
 * Text inside a Markdown line: line breaks become spaces, and every character
 * that could start a link, code, HTML, emphasis, a table or an entity is
 * backslash-escaped. A bare address runs to the next ASCII space or `<`, so one
 * right before a `<` would take in the backslash that escapes it: that one is
 * kept from being a link. What starts a line goes through markdownLine too.
 */
export function markdownInline(text: string): string {
  return text
    .replace(/\r\n|[\r\n\u2028\u2029]/g, " ")
    .replace(/[\\`*_{}[\]()<>#|~&!]/g, (c) => `\\${c}`)
    .replace(/[^ \t\n\r\f\v<]+<?/g, (run) => (run.endsWith("<") ? run.replace(BARE, "\\$&") : run));
}

/**
 * A Motif's words inside a Markdown line: as markdownInline, and no bare
 * address in them is a link (D-375) in a reader that honours the escape, as
 * GitHub's does. `remark-gfm` still makes one of it, which goes where it says.
 */
export function markdownWords(text: string): string {
  return markdownInline(text).replace(/(?<!\\):(?=\/\/)|(?<=www)\./gi, "\\$&");
}

/** A whole escaped line: no space before it (four would make it code), and a leading list or rule marker escaped. */
export function markdownLine(line: string): string {
  return line.replace(/^\s+/, "").replace(/^([-+=])/, "\\$1").replace(/^(\d+)([.)])/, "$1\\$2");
}

/** Text that is a Markdown paragraph, list item or heading by itself. */
export function markdownText(text: string): string {
  return markdownLine(markdownInline(text));
}

/** The URL, if it is absolute https without credentials; otherwise null, and the link isn't live. */
export function safeHref(url: string): string | null {
  if (!/^https:\/\//i.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.hostname === "") return null;
  return u.href;
}
