// Shortening a Tool result to the chat's limit (FU-1043). Pure. Motifs
// answer JSON, and a plain cut keeps its start and loses its end: the last
// roles of a work history were gone, and the model couldn't tell how many.
// So a JSON answer is shortened by its shape instead. Every item of a list
// stays, small values whole, and what is long shares the room evenly. A
// list inside an item loses its last entries whole. Whatever was left out is
// marked, and the result is never longer than a plain cut's. The rules go by
// shape alone, but for one name: an object's `sources` stay whole, or the
// object goes, so a claim is never shown without saying where it is from (D-50).
import { codePoints } from "./limits.ts";

/** Marks text cut to its limit, so the model knows it saw only part. */
export const CUT = " [cut]";
/** Stands for a value, or the rest of a list, that was left out. */
export const LEFT_OUT = "[cut]";
/** The least room an item of a list is worth keeping in: with less for each, the last items go instead. */
export const ITEM_MIN = 300;
/** The one field that is never shortened: what an item rests on. */
const SOURCES = "sources";
/** Values nested deeper than this are left out, so a hostile answer can't make the work grow with its depth. */
const MAX_DEPTH = 12;

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

const size = (v: Json): number => codePoints(JSON.stringify(v));
const LEFT_OUT_SIZE = size(LEFT_OUT);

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

/** The start of `s` that fits `room` as JSON, marked. One long ASCII word (a link, an id) is left out whole: part of one would be a wrong one. */
function fitString(s: string, room: number): string {
  if (/^[\x21-\x7e]+$/.test(s)) return LEFT_OUT;
  let left = room - size(CUT);
  let kept = "";
  for (const c of s) {
    left -= size(c) - 2;
    if (left < 0) break;
    kept += c;
  }
  return kept === "" ? LEFT_OUT : kept + CUT;
}

/** A list whose items all matter: each stays, sharing the room, unless that would leave them less than ITEM_MIN each. */
function fitItems(items: readonly Json[], room: number, depth: number): Json {
  const sizes = items.map(size);
  // How many of the first items fit when each gets what it needs, or ITEM_MIN; every one takes a comma or bracket too.
  const ends = LEFT_OUT_SIZE + 2;
  let used = 1;
  let withMark = 0;
  let n = 0;
  for (const s of sizes) {
    used += Math.min(s, ITEM_MIN) + 1;
    if (used > room) break;
    n++;
    if (used + ends - 1 <= room) withMark = n;
  }
  const all = n === items.length;
  const kept = all ? n : withMark;
  if (kept === 0) return fitDetails(items, room, depth);
  const itemRoom = room - (kept + 1) - (all ? 0 : LEFT_OUT_SIZE + 1);
  const given = share(sizes.slice(0, kept), itemRoom);
  const out = items.slice(0, kept).map((v, i) => fit(v, given[i] ?? 0, true, depth + 1));
  // Entries leave whole, so an item seldom fills its share. What is left over goes to the first items first: Motifs list the newest or the best match first.
  let spare = itemRoom - out.reduce((sum: number, v) => sum + size(v), 0);
  items.slice(0, kept).forEach((v, i) => {
    const before = size(out[i] ?? null);
    if (before === sizes[i]) return;
    const fuller = fit(v, before + spare, true, depth + 1);
    const after = size(fuller);
    if (after <= before) return;
    out[i] = fuller;
    spare -= after - before;
  });
  return all ? out : [...out, LEFT_OUT];
}

/** A list inside an item: its first entries whole, as many as fit; when not even one does, the start of the first. */
function fitDetails(entries: readonly Json[], room: number, depth: number): Json {
  const out: Json[] = [];
  let left = room - 2 - LEFT_OUT_SIZE;
  for (const e of entries) {
    const need = size(e) + 1;
    if (need > left) break;
    left -= need;
    out.push(e);
  }
  if (out.length === 0) {
    const first = entries[0];
    // The comma, then room for more than the mark alone.
    if (first === undefined || left - 1 <= LEFT_OUT_SIZE) return LEFT_OUT;
    const start = fit(first, left - 1, true, depth + 1);
    if (start === LEFT_OUT) return LEFT_OUT;
    out.push(start);
    if (entries.length === 1) return out;
  }
  return [...out, LEFT_OUT];
}

function fitObject(o: { readonly [key: string]: Json }, room: number, inItem: boolean, depth: number): Json {
  const entries = Object.entries(o);
  // Each entry: its key, a colon, and a comma or bracket.
  const frame = 1 + entries.reduce((n, [k]) => n + size(k) + 2, 0);
  const sizes = entries.map(([, v]) => size(v));
  const sources = entries.reduce((n, [k], i) => (k === SOURCES ? n + (sizes[i] ?? 0) : n), 0);
  const shared = share(entries.map(([k], i) => (k === SOURCES ? 0 : (sizes[i] ?? 0))), room - frame - sources);
  const given = entries.map(([k], i) => (k === SOURCES ? (sizes[i] ?? 0) : (shared[i] ?? 0)));
  if (frame + sources > room) return LEFT_OUT;
  if (given.some((g, i) => g < (sizes[i] ?? 0) && g < LEFT_OUT_SIZE)) return LEFT_OUT;
  return Object.fromEntries(entries.map(([k, v], i) => [k, fit(v, given[i] ?? 0, inItem, depth + 1)]));
}

/** `v`, no longer than `room` as JSON (`room` holds LEFT_OUT at least, or all of `v`). `inItem` is whether a list's item holds it. */
function fit(v: Json, room: number, inItem: boolean, depth: number): Json {
  if (size(v) <= room) return v;
  if (typeof v === "string") return fitString(v, room);
  if (v === null || typeof v !== "object" || depth >= MAX_DEPTH) return LEFT_OUT;
  if (Array.isArray(v)) return inItem ? fitDetails(v, room, depth) : fitItems(v, room, depth);
  return fitObject(v as { readonly [key: string]: Json }, room, inItem, depth);
}

/** `text` as JSON shortened by its shape to `max` code points, or null when it isn't a JSON list or object, or nothing of it fits. */
function shortenJson(text: string, max: number): string | null {
  try {
    const compact = JSON.stringify(JSON.parse(text)).normalize("NFC");
    if (codePoints(compact) <= max) return compact;
    const v = JSON.parse(compact) as Json;
    if (v === null || typeof v !== "object") return null;
    const fitted = fit(v, max, false, 0);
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
