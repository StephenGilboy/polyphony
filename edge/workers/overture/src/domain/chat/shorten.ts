// Shortening a Tool result to the chat's limit (FU-1043). Pure. Motifs
// answer JSON, and a plain cut keeps its start and loses its end: the last
// roles of a work history were gone, and the model couldn't tell how many.
// So a JSON answer is shortened by its shape instead. Every item of a list
// stays, with its short values (names, titles, dates) whole, and what is long
// shares the room that is left. A list inside an item keeps its first
// entries, and the start of the next. Whatever was left out is marked, and
// the result is never longer than a plain cut's. The rules go by shape, but
// for two things. An object's `sources` stay whole, or the object goes, so a
// claim is never shown without saying where it is from (D-50). And
// Repertoire's Lessons keep the plain cut for now (see isLessons).
import { codePoints } from "./limits.ts";

/** Marks text cut to its limit, so the model knows it saw only part. */
export const CUT = " [cut]";
/** Stands for a value, or the rest of a list, that was left out. */
export const LEFT_OUT = "[cut]";
/** The least room an item of a list is worth keeping in: with less for each, the last items go instead. */
export const ITEM_MIN = 300;
/** The least room worth adding to each of a list's items. With less, the first items get it all, since a few words of every text tell nobody anything. */
const EXTRA_MIN = 100;
/** The one field that is never shortened: what an item rests on. */
const SOURCES = "sources";
/** The most characters of a text that is taken for a name, a title or a date: it stays whole. Tonic's names have at most 100, Fugue's titles 120. */
const NAME_MAX = 120;
/** The fewest characters worth showing of a text that is cut. */
const START_MIN = 20;
/** The longest last word taken off a cut text. A longer run is taken for writing without spaces, unless it is a link. */
const WORD_MAX = 60;

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Each list's and object's size, measured once, so a deeply nested answer costs no more than a flat one. */
const measured = new WeakMap<object, number>();

/** The length of `v` as JSON, in code points. */
function size(v: Json): number {
  if (v === null || typeof v !== "object") return codePoints(JSON.stringify(v));
  const known = measured.get(v);
  if (known !== undefined) return known;
  let n = 2;
  if (Array.isArray(v)) {
    for (const e of v as readonly Json[]) n += size(e);
    n += Math.max(0, v.length - 1);
  } else {
    const entries = Object.entries(v as { readonly [key: string]: Json });
    for (const [k, e] of entries) n += size(k) + 1 + size(e);
    n += Math.max(0, entries.length - 1);
  }
  measured.set(v, n);
  return n;
}
const LEFT_OUT_SIZE = size(LEFT_OUT);

/** Each object's least size, measured once. */
const leasts = new WeakMap<object, number>();

/** The size of `v` with its Sources and its short values whole, and every list and long text in it left out. */
function least(v: Json): number {
  const whole = size(v);
  if (typeof v === "string") return codePoints(v) <= NAME_MAX ? whole : LEFT_OUT_SIZE;
  if (v === null || typeof v !== "object") return whole;
  if (Array.isArray(v)) return Math.min(whole, LEFT_OUT_SIZE);
  const known = leasts.get(v);
  if (known !== undefined) return known;
  const n = Object.entries(v as { readonly [key: string]: Json }).reduce((sum, [k, e]) => sum - size(e) + (k === SOURCES ? size(e) : least(e)), whole);
  leasts.set(v, n);
  return n;
}

/** Splits `room` over values of these `sizes`: small ones get all they need, and the others share the rest evenly. */
function share(sizes: readonly number[], room: number): number[] {
  const out = sizes.map(() => 0);
  let left = room;
  sizes
    .map((need, i) => ({ need, i }))
    .sort((a, b) => a.need - b.need)
    .forEach(({ need, i }, k) => {
      const given = Math.min(need, Math.floor(left / (sizes.length - k)));
      out[i] = given;
      left -= given;
    });
  return out;
}

/** Gives each value its floor, and shares the rest of `room` over what they still need. */
function shareAbove(sizes: readonly number[], floors: readonly number[], room: number): number[] {
  const floor = (i: number) => floors[i] ?? 0;
  const rest = room - sizes.reduce((sum, _, i) => sum + floor(i), 0);
  return share(sizes.map((s, i) => s - floor(i)), rest).map((extra, i) => floor(i) + extra);
}

/** The start of `s` that fits `room` as JSON, marked. It ends between words, and a text that is one long word (a link, an id) is left out whole: part of a link would be another link. */
function fitString(s: string, room: number): string {
  if (/^[\x21-\x7e]+$/.test(s)) return LEFT_OUT;
  let left = room - size(CUT);
  let kept = "";
  let next = "";
  /** Where the last word kept starts. */
  let word = 0;
  for (const c of s) {
    left -= size(c) - 2;
    if (left < 0) {
      next = c;
      break;
    }
    kept += c;
    if (/\s/.test(c)) word = kept.length;
  }
  const last = kept.slice(word);
  if (/\S/.test(next) && (last.length <= WORD_MAX || last.includes("://"))) kept = kept.slice(0, word);
  kept = kept.trimEnd();
  return codePoints(kept) < START_MIN ? LEFT_OUT : kept + CUT;
}

/** Whether a shortened value still says something: the start of a text, or a list's first entries. Its Sources alone don't count. */
function says(v: Json): boolean {
  if (typeof v === "string") return v.endsWith(CUT);
  if (v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some((e: Json) => e !== LEFT_OUT);
  return Object.entries(v).some(([k, e]) => k !== SOURCES && says(e as Json));
}

/** A list whose items all matter: each stays, sharing the room, unless that would leave them less than ITEM_MIN each, or less than their names. */
function fitItems(items: readonly Json[], room: number): Json {
  const sizes = items.map(size);
  /** What each item gets before the rest is shared. */
  const floors = items.map((v, i) => Math.min(sizes[i] ?? 0, Math.max(ITEM_MIN, least(v))));
  // How many of the first items fit with that much each; every one takes a comma or bracket too.
  const ends = LEFT_OUT_SIZE + 2;
  let used = 1;
  let withMark = 0;
  let n = 0;
  for (const f of floors) {
    used += f + 1;
    if (used > room) break;
    n++;
    if (used + ends - 1 <= room) withMark = n;
  }
  const all = n === items.length;
  const kept = all ? n : withMark;
  if (kept === 0) {
    // Room for less than one: what fits of the first, however little.
    const first = items[0];
    const forFirst = room - 2 - (items.length > 1 ? LEFT_OUT_SIZE + 1 : 0);
    if (first === undefined || forFirst < LEFT_OUT_SIZE) return LEFT_OUT;
    const start = fit(first, forFirst, true);
    return start === LEFT_OUT ? LEFT_OUT : items.length > 1 ? [start, LEFT_OUT] : [start];
  }
  const itemRoom = room - (kept + 1) - (all ? 0 : LEFT_OUT_SIZE + 1);
  const start = floors.slice(0, kept);
  const scraps = itemRoom - start.reduce((a, b) => a + b, 0) < kept * EXTRA_MIN;
  const given = scraps ? start : shareAbove(sizes.slice(0, kept), start, itemRoom);
  const out = items.slice(0, kept).map((v, i) => fit(v, given[i] ?? 0, true));
  // Entries leave whole, so an item seldom fills its share. What is left over goes to the first items first: Motifs list the newest or the best match first.
  let spare = itemRoom - out.reduce((sum: number, v) => sum + size(v), 0);
  items.slice(0, kept).forEach((v, i) => {
    const before = size(out[i] ?? null);
    if (before === sizes[i]) return;
    const fuller = fit(v, before + spare, true);
    const after = size(fuller);
    if (after <= before) return;
    out[i] = fuller;
    spare -= after - before;
  });
  return all ? out : [...out, LEFT_OUT];
}

/** A list inside an item: its first entries whole, as many as fit, then the start of the next one when there is room for some of it. */
function fitDetails(entries: readonly Json[], room: number): Json {
  const out: Json[] = [];
  // The brackets, and the mark for what comes after.
  let left = room - 2 - LEFT_OUT_SIZE;
  for (const e of entries) {
    // One more for its comma.
    const need = size(e) + 1;
    if (need <= left) {
      left -= need;
      out.push(e);
      continue;
    }
    const start = left - 1 >= LEFT_OUT_SIZE ? fit(e, left - 1, true) : LEFT_OUT;
    if (says(start)) out.push(start);
    break;
  }
  if (out.length === 0) return LEFT_OUT;
  // The last entry, if shortened, holds its own mark.
  return out.length === entries.length ? out : [...out, LEFT_OUT];
}

function fitObject(o: { readonly [key: string]: Json }, room: number, inItem: boolean): Json {
  const entries = Object.entries(o);
  // Each entry: its key, a colon, and a comma or bracket.
  const frame = 1 + entries.reduce((n, [k]) => n + size(k) + 2, 0);
  const sizes = entries.map(([, v]) => size(v));
  const sources = entries.reduce((n, [k], i) => (k === SOURCES ? n + (sizes[i] ?? 0) : n), 0);
  if (frame + sources > room) return LEFT_OUT;
  // Short values come before long ones; with too little room for even those, all but the Sources share it evenly.
  const floors = entries.map(([k, v], i) => (k === SOURCES ? (sizes[i] ?? 0) : least(v)));
  const roomy = frame + floors.reduce((n, f) => n + f, 0) <= room;
  const given = shareAbove(sizes, roomy ? floors : floors.map((f, i) => (entries[i]?.[0] === SOURCES ? f : 0)), room - frame);
  if (given.some((g, i) => g < (sizes[i] ?? 0) && g < LEFT_OUT_SIZE)) return LEFT_OUT;
  return Object.fromEntries(entries.map(([k, v], i) => [k, fit(v, given[i] ?? 0, inItem)]));
}

/** `v`, no longer than `room` as JSON (`room` holds LEFT_OUT at least, or all of `v`). `inItem` is whether a list's item holds it. */
function fit(v: Json, room: number, inItem: boolean): Json {
  if (size(v) <= room) return v;
  if (typeof v === "string") return fitString(v, room);
  if (v === null || typeof v !== "object") return LEFT_OUT;
  if (Array.isArray(v)) return inItem ? fitDetails(v, room) : fitItems(v, room);
  return fitObject(v as { readonly [key: string]: Json }, room, inItem);
}

/**
 * Whether `v` is Repertoire's answer with Lessons: data (`found`, or `view`
 * for one) beside the same Lessons rendered as `text`. Only the text says how
 * old a Lesson is, which every answer must (D-344), so leaving either out by
 * shape would lose something. They keep the plain cut they had (FU-1045).
 */
function isLessons(v: Json): boolean {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as { readonly [key: string]: Json };
  return typeof o["text"] === "string" && ("found" in o || "view" in o);
}

/** `text` as JSON shortened by its shape to `max` code points, or null when it isn't a JSON list or object, or nothing of it fits. */
function shortenJson(text: string, max: number): string | null {
  try {
    const compact = JSON.stringify(JSON.parse(text)).normalize("NFC");
    const v = JSON.parse(compact) as Json;
    if (isLessons(v)) return null;
    if (codePoints(compact) <= max) return compact;
    if (v === null || typeof v !== "object") return null;
    const fitted = fit(v, max, false);
    if (fitted === LEFT_OUT) return null;
    const out = JSON.stringify(fitted);
    return codePoints(out) <= max ? out : null;
  } catch {
    // Not JSON, or nested too deeply to read.
    return null;
  }
}

/** `text` in NFC, whole when it has at most `max` code points; else shortened by its shape, or, when it has none, its first `max` code points and CUT. */
export function shorten(text: string, max: number): string {
  const whole = text.normalize("NFC");
  if (codePoints(whole) <= max) return whole;
  return shortenJson(whole, max) ?? Array.from(whole).slice(0, max).join("") + CUT;
}
