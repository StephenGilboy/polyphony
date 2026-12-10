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
 * Text for a Markdown paragraph, list item or heading: one line (line breaks
 * become spaces), every character that could start a link, code, HTML,
 * emphasis, a table or an entity backslash-escaped, and a leading list,
 * heading or rule marker escaped too.
 */
export function markdownText(text: string): string {
  const one = text.replace(/\r\n|[\r\n\u2028\u2029]/g, " ").replace(/^\s+/, "");
  const escaped = one.replace(/[\\`*_{}[\]()<>#|~&!]/g, (c) => `\\${c}`);
  return escaped.replace(/^([-+=])/, "\\$1").replace(/^(\d+)([.)])/, "$1\\$2");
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
