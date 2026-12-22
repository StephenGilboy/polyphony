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

/**
 * Text inside a Markdown line: line breaks become spaces, and every character
 * that could start a link, code, HTML, emphasis, a table or an entity is
 * backslash-escaped. What starts a line goes through markdownLine too.
 */
export function markdownInline(text: string): string {
  return text.replace(/\r\n|[\r\n\u2028\u2029]/g, " ").replace(/[\\`*_{}[\]()<>#|~&!]/g, (c) => `\\${c}`);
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
