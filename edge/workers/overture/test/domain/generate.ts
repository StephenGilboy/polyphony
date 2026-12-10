// A small, seeded generator of hostile strings (no dependency): characters
// that mean something in HTML or Markdown, URL schemes, whitespace and
// controls, in random runs.
const PIECES = ["<", ">", '"', "'", "`", "&", "](", "[", "]", "(", ")", "*", "_", "#", "|", "~", "\\", "-", "+", "1.", "\n", "\r", "\t", " ", "javascript:", "https://", "<script>", "</", "=", "!", "a", "Z", "é", "‮", "&lt;", "<!--"];

export function hostileStrings(count: number, seed = 0x5eed): string[] {
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state;
  };
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = 1 + (next() % 12);
    let s = "";
    for (let j = 0; j < len; j++) s += PIECES[next() % PIECES.length];
    out.push(s);
  }
  return out;
}
