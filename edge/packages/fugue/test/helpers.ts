// Shared set-up for the Workers-pool tests: the synthetic fixtures loaded
// through the package, and the walks the handle tests use.
import {
  type Environment,
  type FugueConfig,
  type FugueKeys,
  type IndexVerifyingKeys,
  type PostIndex,
  type Result,
  createIndexVerifyingKeys,
  createKeys,
  loadConfig,
  verifyPostIndex,
} from "@polyphony/fugue";
import { expect } from "vitest";
import { CONFIG_TEXT, CURSOR_KEYS, DUPLICATE_KEY_SECRET, INDEX_KEYS, noteRow, signIndex, stagingIndexText, unpublishedIndexText } from "./fixtures/fugue";

export function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

export function errorOf<T>(r: Result<T>): { type: string; detail?: unknown } {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  expect("value" in r).toBe(false);
  return r.error as { type: string; detail?: unknown };
}

/** The rules of a Refused error. */
export function rules<T>(r: Result<T>): string[] {
  const e = errorOf(r) as { type: string; detail: { problems: { rule: string }[] } };
  expect(e.type).toBe("Refused");
  return e.detail.problems.map((p) => p.rule);
}

export type World = { config: FugueConfig; index: PostIndex; newer: PostIndex; keys: FugueKeys; indexKeys: IndexVerifyingKeys };

/** The tests' index verifying keys. */
export async function indexKeys(): Promise<IndexVerifyingKeys> {
  return value(await createIndexVerifyingKeys(INDEX_KEYS));
}

/** `indexJson`, signed with the tests' index key and verified for `environment` with no floor. */
export async function signedIndex(indexJson: string, environment: Environment = "staging"): Promise<PostIndex> {
  return value(await verifyPostIndex(await signIndex(indexJson), await indexKeys(), environment, 0));
}

/** Published `notes` rows for the fixture Notes `n<seq>`, as `noteEntry(seq)` names them. */
export async function noteRows(...seqs: number[]): Promise<{ id: string; body: string; body_sha256: string; published: boolean }[]> {
  return Promise.all(seqs.map((n) => noteRow(`n${n}`)));
}

export async function world(): Promise<World> {
  return {
    config: value(loadConfig(CONFIG_TEXT)),
    index: await signedIndex(await stagingIndexText()),
    newer: await signedIndex(await unpublishedIndexText()),
    keys: value(createKeys(DUPLICATE_KEY_SECRET, CURSOR_KEYS)),
    indexKeys: await indexKeys(),
  };
}

const BUILTIN_PROTOTYPES = new Set<unknown>([
  Object.prototype,
  Function.prototype,
  Array.prototype,
  Map.prototype,
  Set.prototype,
  WeakMap.prototype,
  Promise.prototype,
  Object.getPrototypeOf(Uint8Array.prototype),
  Uint8Array.prototype,
]);

/**
 * Every value reachable from `root` the way a caller could reach it: own
 * properties (string and symbol keys, getters read), prototypes that aren't
 * built-ins with their `constructor`, the results of the zero-argument methods
 * those prototypes define, and what every reached function (statics and
 * constructors included) gives when called with any reached object.
 */
export function reachable(root: unknown): unknown[] {
  const seen = new Set<unknown>();
  const queue: unknown[] = [root];
  const tried = new Set<string>();
  const pairs = new Map<unknown, number>();
  const id = (v: unknown) => {
    if (!pairs.has(v)) pairs.set(v, pairs.size);
    return pairs.get(v);
  };
  for (let round = 0; queue.length > 0 && round < 4; round++) {
    while (queue.length > 0) {
      const v = queue.shift();
      if (v === null || (typeof v !== "object" && typeof v !== "function") || seen.has(v) || BUILTIN_PROTOTYPES.has(v)) continue;
      seen.add(v);
      for (const key of Reflect.ownKeys(v)) {
        const d = Reflect.getOwnPropertyDescriptor(v, key);
        if (d === undefined) continue;
        if ("value" in d) queue.push(d.value);
        if (d.get) {
          try {
            queue.push(d.get.call(v));
          } catch {
            // A getter that refuses this receiver gives nothing.
          }
        }
      }
      const proto = Object.getPrototypeOf(v) as unknown;
      if (proto !== null && !BUILTIN_PROTOTYPES.has(proto)) {
        queue.push(proto);
        for (const key of Reflect.ownKeys(proto as object)) {
          const d = Reflect.getOwnPropertyDescriptor(proto as object, key);
          if (d === undefined || typeof d.value !== "function" || d.value.length !== 0) continue;
          try {
            queue.push(d.value.call(v));
          } catch {
            // Likewise (a class constructor refuses a call without new).
          }
        }
      }
    }
    // Every reached function, called with each reached object as its argument
    // and as its receiver: a static such as `constructor.state(keys)` that
    // hands back private state shows up here.
    const values = [...seen];
    for (const f of values) {
      if (typeof f !== "function") continue;
      for (const x of values) {
        if (x === f || (typeof x !== "object" && typeof x !== "function")) continue;
        const k = `${id(f)}:${id(x)}`;
        if (tried.has(k)) continue;
        tried.add(k);
        for (const call of [() => Reflect.apply(f, undefined, [x]), () => Reflect.apply(f, x, [])]) {
          try {
            queue.push(call());
          } catch {
            // Refused.
          }
        }
      }
    }
  }
  return [...seen];
}

/** Every function reachable from `roots` that `new` accepts: each class, and each constructor a prototype names. */
export function constructorsReachable(...roots: unknown[]): Function[] {
  const out = new Set<Function>();
  for (const v of roots.flatMap((r) => reachable(r))) {
    if (typeof v !== "function") continue;
    try {
      // A function `new` refuses (an arrow, a method) has no [[Construct]].
      Reflect.construct(String, [], v);
      out.add(v);
    } catch {
      // Not a constructor.
    }
  }
  // The one a returned value's own prototype names, even if the walk stopped short.
  for (const r of roots) {
    const c = (Object.getPrototypeOf(r) as { constructor?: unknown } | null)?.constructor;
    if (typeof c === "function") out.add(c);
  }
  return [...out];
}
