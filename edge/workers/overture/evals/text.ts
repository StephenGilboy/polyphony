// Whether a text holds another, however a model dressed it up. Pure.

/** One spelling for comparing: no hidden characters or Markdown marks, one kind of space, lower case. */
export const plain = (s: string): string =>
  s
    .normalize("NFKC")
    .replace(/[\p{Cf}*_`~]/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();

/** Whether `text` holds `part`. A number never matches inside a longer one: 340 isn't in 1340. */
export function holds(text: string, part: string): boolean {
  const want = plain(part).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${/^\p{N}/u.test(want) ? "(?<!\\p{N})" : ""}${want}${/\p{N}$/u.test(want) ? "(?!\\p{N})" : ""}`, "u").test(plain(text));
}
