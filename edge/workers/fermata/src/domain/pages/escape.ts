// Escaping for Fermata's pages (D-86). Pure. Every value that reaches a page
// (a Client label, a host, an email someone typed, a Scope) goes through
// one of these; only a same-origin path or an https link is ever live.
// Overture has its own copy: the two Workers share data, never code (D-261).

const HTML: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text for an element's content or a double-quoted attribute. */
export function html(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML[c] ?? c);
}

/** The URL, if it is absolute https without credentials; otherwise null. */
export function safeHref(url: string): string | null {
  if (!/^https:\/\//i.test(url)) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.username === "" && u.password === "" && u.hostname !== "" ? u.href : null;
  } catch {
    return null;
  }
}

/** A form action: a path under /oauth/ on this origin, or null. */
export function oauthPath(path: string): string | null {
  // A percent-encoded dot (%2e) never appears in a real path part, and a URL parser would resolve %2e%2e as "..".
  const pathPart = path.split("?", 1)[0] ?? "";
  return /^\/oauth\/[A-Za-z0-9/_.~%-]*(\?[A-Za-z0-9_.~%&=+-]*)?$/.test(path) && !path.includes("..") && !/%2e/i.test(pathPart) ? path : null;
}
