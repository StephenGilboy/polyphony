// Which copy is restored, whether a store was lost, and which sets may go
// (OPS-0005, plan section 4). Pure: every fact is handed in.
import type { CopyIndex } from "./copy-index.ts";
import { BackupError } from "./error.ts";
import { partPath, setTime } from "./set.ts";

/**
 * What is known of a component's copy in one set. A refused copy still
 * carries its index when that verified (a part is missing, say): what it
 * signs for, an Owner's choice to start empty above all, still counts.
 */
export type Candidate = { readonly set: string; readonly index: CopyIndex } | { readonly set: string; readonly refused: string; readonly index?: CopyIndex };
/** A part as it lies in the bucket. */
export interface FoundPart {
  readonly bytes: number;
  readonly sha256: string;
}
/** What judging a component's copies needs of its declaration; a data Worker hands this much over (`describeCopies`). */
export interface Described {
  readonly component: string;
  readonly stores: readonly { readonly store: string; readonly mayBeEmpty?: boolean }[];
}
export interface PassedOver {
  readonly set: string;
  readonly reason: string;
}
export interface Choice {
  readonly chosen: CopyIndex | null;
  /** Every newer copy than the chosen one, newest first, and why it isn't used. */
  readonly passedOver: readonly PassedOver[];
}

/** Why a verified copy is incomplete, or null when every part it signs for is there, unchanged, in its own place. */
export function missingPart(index: CopyIndex, found: ReadonlyMap<string, FoundPart>): string | null {
  for (const [order, p] of index.parts.entries()) {
    const there = found.get(partPath(index.set, index.component, order, p.store));
    if (there === undefined) return `${p.store} is missing`;
    if (there.sha256 !== p.sha256 || there.bytes !== p.bytes) return `${p.store} was altered`;
  }
  return null;
}

const countOf = (index: CopyIndex, store: string) => index.parts.find((p) => p.store === store)?.count ?? 0;

/**
 * The component's newest usable copy. A failed night has no index, so it is
 * passed over; so is a copy with an empty store that an older copy had data
 * in, which is what the nights after a loss look like. An empty store the
 * declaration allows, or one the Owner chose to start empty, is no such sign.
 */
export function chooseCopy(declaration: Described, candidates: readonly Candidate[]): Choice {
  const newestFirst = candidates.toSorted((a, b) => (a.set < b.set ? 1 : a.set > b.set ? -1 : 0));
  const copies = newestFirst.flatMap((c) => (c.index === undefined ? [] : [c.index]));
  const startedAt = copies.find((c) => c.startedEmpty.length > 0)?.set ?? "";
  const stores = declaration.stores.filter((s) => s.mayBeEmpty !== true).map((s) => s.store);
  const passedOver: PassedOver[] = [];
  for (const c of newestFirst) {
    if ("refused" in c) {
      passedOver.push({ set: c.set, reason: c.refused });
      continue;
    }
    if (c.set < startedAt) {
      passedOver.push({ set: c.set, reason: `older than the Owner's choice to start empty (${startedAt})` });
      continue;
    }
    const older = copies.filter((o) => o.set < c.set);
    const emptied = stores
      .filter((s) => countOf(c.index, s) === 0)
      .flatMap((s) => {
        const chose = [c.index, ...older].find((o) => o.startedEmpty.includes(s))?.set ?? "";
        const had = older.find((o) => o.set >= chose && countOf(o, s) > 0);
        return had === undefined ? [] : [`${s} is empty, but had data in ${had.set}`];
      });
    if (emptied.length === 0) return { chosen: c.index, passedOver };
    passedOver.push({ set: c.set, reason: emptied.join("; ") });
  }
  return { chosen: null, passedOver };
}

/**
 * The copy that says whether a live store was lost: the newest one whose
 * index verified and that isn't passed over for an emptied store or a start
 * empty. It may lack a part, because nothing is restored from it: a copy
 * that can't be used must never make a healthy store look lost.
 */
export function judgingCopy(declaration: Described, candidates: readonly Candidate[]): CopyIndex | null {
  return chooseCopy(declaration, candidates.map((c) => (c.index === undefined ? c : { set: c.set, index: c.index }))).chosen;
}

/** Fewer rows than this can come and go without meaning anything. */
const SHRINK_FROM = 10;

/** The stores that lost more than half of what an older copy had. A store that may be empty comes and goes, so it says nothing. */
export function shrunkStores(described: Described, before: CopyIndex, after: CopyIndex): string[] {
  return described.stores
    .filter((s) => s.mayBeEmpty !== true)
    .map((s) => s.store)
    .filter((s) => countOf(before, s) >= SHRINK_FROM && countOf(after, s) * 2 < countOf(before, s));
}

/** A live store as the deploy finds it. */
export interface FoundStore {
  /** No tables, keys or objects at all. */
  readonly empty: boolean;
  readonly resource: string;
  /** Unix seconds. An R2 bucket must have it: it is bound by name, so only its age tells a new one apart. */
  readonly createdAt?: number;
}
export type StoreState = "has-data" | "lost" | "emptied" | "no-copy";

/** Only a lost store is ever restored: an empty one that is still the store the copy names was emptied, or its list is stale. */
export function judgeStore(found: FoundStore, chosen: CopyIndex | null, store: string): StoreState {
  if (!found.empty) return "has-data";
  const named = chosen?.parts.find((p) => p.store === store);
  if (chosen === null || named === undefined) return "no-copy";
  if (named.resource !== found.resource) return "lost";
  if (named.kind !== "r2") return "emptied";
  if (found.createdAt === undefined) throw new BackupError(`${store}: when its bucket was made is not known`);
  return found.createdAt > chosen.madeAt ? "lost" : "emptied";
}

/** Copies are kept this long, then go once something newer can stand in for them. */
export const KEEP_SECONDS = 30 * 24 * 60 * 60;

/** A set in the bucket: each component with a copy in it, and whether that copy is usable. */
export interface KeptSet {
  readonly set: string;
  readonly components: Readonly<Record<string, boolean>>;
}

/** The sets old enough to go whose every component has a newer usable copy. */
export function setsToPrune(sets: readonly KeptSet[], now: number): string[] {
  return sets
    .filter((s) => {
      const at = setTime(s.set);
      if (at === null || now - at < KEEP_SECONDS) return false;
      return Object.keys(s.components).every((c) => sets.some((n) => n.set > s.set && setTime(n.set) !== null && n.components[c] === true));
    })
    .map((s) => s.set);
}
