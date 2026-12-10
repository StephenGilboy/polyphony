// Content negotiation for a page with a Markdown twin (D-80). Pure. HTML
// unless the Accept header weights text/markdown strictly above every HTML
// type (text/html, text/*, */*), or lists it first among equals. A missing
// or unreadable header gives HTML.

export type Format = "html" | "markdown";

const HTML_TYPES = new Set(["text/html", "text/*", "*/*"]);

interface Entry {
  readonly type: string;
  readonly q: number;
  readonly index: number;
}

function entries(accept: string): Entry[] {
  const out: Entry[] = [];
  accept.split(",").forEach((raw, index) => {
    const [type, ...params] = raw.split(";").map((p) => p.trim());
    if (!type) return;
    let q = 1;
    for (const p of params) {
      const m = /^q\s*=\s*(.*)$/i.exec(p);
      if (!m) continue;
      const v = m[1] ?? "";
      if (!/^(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(v)) return; // an unreadable weight drops the entry
      q = Number(v);
    }
    out.push({ type: type.toLowerCase(), q, index });
  });
  return out;
}

export function preferredFormat(accept: string | null): Format {
  if (accept === null) return "html";
  const list = entries(accept);
  const best = (match: (t: string) => boolean): Entry | undefined =>
    list.filter((e) => match(e.type)).reduce<Entry | undefined>((a, e) => (a === undefined || e.q > a.q ? e : a), undefined);
  const md = best((t) => t === "text/markdown");
  if (md === undefined || md.q === 0) return "html";
  const html = best((t) => HTML_TYPES.has(t));
  if (html === undefined || md.q > html.q) return "markdown";
  if (md.q === html.q && md.index < html.index) return "markdown";
  return "html";
}
