// Removes every link from a Motif's answer that its declared links don't
// cover. A chat client may load a picture or follow a link on its own, so a
// link is a way out for data.
const GONE = "[link removed]";
const allowed = (target, links) =>
  links.some((l) => target.startsWith(l.prefix) && /^[A-Za-z0-9-]{0,64}$/.test(target.slice(l.prefix.length)));

function cleanText(input, links) {
  // Invisible characters can split a scheme so that a filter misses it.
  let text = input.normalize("NFKC").replace(/[\p{Cf}\p{Cc}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""));
  const kept = [];
  const keep = (url) => `\u0001${kept.push(url) - 1}\u0002`;
  text = text.replace(/https:\/\/[^\s<>()[\]"'`\\]+/g, (url) => {
    const bare = url.replace(/[.,;:!?]+$/, "");
    return allowed(bare, links) ? keep(bare) + url.slice(bare.length) : url;
  });
  text = text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    // Markdown targets, whatever they hold, unless they are a kept link.
    .replace(/\](\s*)\((?!\u0001\d+\u0002\))/g, "]$1 \\(")
    .replace(/\](\s*):/g, "]$1 \\:")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, GONE)
    .replace(/\b(?:data|javascript|mailto|tel):\S*/gi, GONE)
    .replace(/\bwww\.\S*/gi, GONE)
    .replace(/\S+@\S+\.\S+/g, GONE)
    .replace(/(^|[^\w])\/\/\S+/g, `$1${GONE}`)
    // A bare name such as evil.example/x becomes a link in some clients.
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?=[/:?#])\S*/gi, GONE);
  return text.replace(/\u0001(\d+)\u0002/g, (_, i) => kept[Number(i)]);
}

export function cleanAnswer(raw, links = []) {
  if (!raw || !Array.isArray(raw.content)) return { error: "bad answer" };
  if (Object.keys(raw).some((k) => k !== "content")) return { error: "answer part not allowed" };
  const content = [];
  for (const part of raw.content) {
    if (part?.type !== "text" || typeof part.text !== "string" || Object.keys(part).length !== 2) {
      return { error: "answer part not allowed" };
    }
    content.push({ type: "text", text: cleanText(part.text, links) });
  }
  return { content };
}
