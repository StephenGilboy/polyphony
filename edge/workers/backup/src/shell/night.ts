// One night's run (OPS-0005, plan section 2): ask each data Worker for its
// copy, put it in the bucket, judge what is there, send the good copies
// outside Cloudflare (D-399), let go of what is too old in both places. One
// component's failure never stops another's copy.
import { BackupError, type BackupEntrypoint, type Described, type Environment, parseVerifiers, setIdAt, setsToPrune } from "@polyphony/backup";
import { type Alert, judgeTonight, keptSets, words } from "./judge.ts";
import { type CopiesBucket, type Shelf, filesOf, putFile, readCopies, readFile, readShelf, removeSets } from "./bucket.ts";
import { type Outside, openOutside } from "./outside.ts";

/** Each component that is copied, and the binding to its `Backup` entrypoint. */
export const SOURCES = { fermata: "FERMATA", "motif-fugue": "MOTIF_FUGUE", "motif-repertoire": "MOTIF_REPERTOIRE", "motif-tonic": "MOTIF_TONIC" } as const;
type Component = keyof typeof SOURCES;

export type BackupEnv = Readonly<Record<(typeof SOURCES)[Component], BackupEntrypoint>> & {
  readonly COPIES: CopiesBucket;
  readonly POLYPHONY_ENVIRONMENT: Environment;
  readonly BACKUP_VERIFYING_KEYS: string;
  /** The Worker's one secret: a Backblaze key that can add files to one bucket (outside.ts). */
  readonly OUTSIDE_KEY: string;
};
export interface Clock {
  /** Unix seconds. */
  now(): number;
  wait(ms: number): Promise<void>;
}
export interface Night {
  readonly copied: number;
  readonly removed: number;
}
/** Told of each problem as soon as it is found, so nothing that breaks later can hide it. */
export type Tell = (problem: Alert) => void;

/**
 * Environments whose copies stay in Cloudflare for now. A copy at Backblaze is
 * locked for its 30 days and can't be sealed again, so production's wait for
 * the post-quantum recovery keys (FU-904). The daily check reads this too.
 */
export const HELD_BACK: readonly Environment[] = ["production"];

/** KV can take a minute to show a write everywhere, which is the one failure that clears by itself. */
export const RETRY_AFTER_MS = 75_000;
/** The lock counts from each file's own arrival, minutes after its set's id. */
const LOCK_MARGIN_SECONDS = 60 * 60;

type Copied = { readonly set: string; readonly described: Described; readonly nearLimit: boolean };

/** Takes one component's copy. Throws, leaving a set without an index, when any of it fails. */
async function takeCopy(env: BackupEnv, component: Component, clock: Clock): Promise<Copied> {
  const source = env[SOURCES[component]];
  const described = await source.describe();
  if (described.component !== component) throw new BackupError("another component answered");
  const set = setIdAt(clock.now());
  const next = await source.copy(set);
  let nearLimit = false;
  try {
    for (;;) {
      const answer = await next();
      if ("failed" in answer) throw new BackupError(answer.failed);
      if ("done" in answer) return { set, described, nearLimit };
      nearLimit ||= answer.file.nearLimit;
      await putFile(env.COPIES, set, component, answer.file);
    }
  } finally {
    // Over RPC this is a stub that keeps the data Worker's call open.
    (next as { [Symbol.dispose]?: () => void })[Symbol.dispose]?.();
  }
}

/** A refusal's own words, or `otherwise` for an error that isn't ours, whose text could quote anything. */
const why = (e: unknown, otherwise: string) => words(e instanceof BackupError ? e.message : otherwise);

/** Judges tonight's copies one component at a time: one that can't be judged has no usable copy, so nothing of its is removed. */
async function judge(env: BackupEnv, copied: ReadonlyMap<Component, Copied>, tell: Tell) {
  const verifiers = await parseVerifiers(env.BACKUP_VERIFYING_KEYS);
  const shelf = await readShelf(env.COPIES);
  const usable = new Map<string, string | null>();
  for (const [component, { set, described }] of copied) {
    try {
      const judged = judgeTonight(described, await readCopies(env.COPIES, shelf, component, env.POLYPHONY_ENVIRONMENT, verifiers), set);
      usable.set(component, judged.usable);
      judged.alerts.forEach(tell);
    } catch (e) {
      tell(`${component}:${why(e, "copies could not be judged")}`);
    }
  }
  return { shelf, usable };
}

/**
 * Sends each component's copy from tonight, if it is a usable one, and says
 * which arrived whole. The index goes last, as it does here, so a copy that
 * is cut off is never one.
 */
async function sendOutside(env: BackupEnv, outside: Outside, shelf: Shelf, tonight: ReadonlyMap<string, string>, tell: Tell): Promise<ReadonlySet<string>> {
  const sent = new Set<string>();
  for (const [component, set] of tonight) {
    try {
      for (const path of filesOf(shelf, set, component)) await outside.add(path, await readFile(env.COPIES, path));
      sent.add(component);
    } catch (e) {
      tell(`${component}:${why(e, "outside copy failed")}`);
    }
  }
  return sent;
}

export async function runNight(env: BackupEnv, clock: Clock, tell: Tell, heldBack = HELD_BACK): Promise<Night> {
  const copied = new Map<Component, Copied>();
  const attempt = async (components: readonly Component[], last: boolean): Promise<Component[]> => {
    const failed: Component[] = [];
    for (const c of components) {
      try {
        const copy = await takeCopy(env, c, clock);
        copied.set(c, copy);
        if (copy.nearLimit) tell(`${c}:${words("over half the size limit")}`);
      } catch (e) {
        failed.push(c);
        if (last) tell(`${c}:${why(e, "copy failed unexpectedly")}`);
      }
    }
    return failed;
  };
  const again = await attempt(Object.keys(SOURCES) as Component[], false);
  if (again.length > 0) {
    await clock.wait(RETRY_AFTER_MS);
    await attempt(again, true);
  }

  let judged: Awaited<ReturnType<typeof judge>>;
  try {
    judged = await judge(env, copied, tell);
  } catch (e) {
    tell(`all:${why(e, "the bucket could not be read")}`);
    return { copied: copied.size, removed: 0 };
  }
  const { shelf, usable } = judged;
  const result = { copied: copied.size, removed: 0 };
  let outside: Outside | null = null;
  try {
    if (!heldBack.includes(env.POLYPHONY_ENVIRONMENT)) outside = await openOutside(env.OUTSIDE_KEY, clock);
  } catch (e) {
    tell(`all:${why(e, "outside store could not be opened")}`);
    return result;
  }
  const tonight = new Map([...copied].filter(([c, { set }]) => usable.get(c) === set).map(([c, { set }]) => [c as string, set]));
  const sent = outside === null ? new Set(tonight.keys()) : await sendOutside(env, outside, shelf, tonight, tell);

  // A set goes only once each of its components has tonight's copy in both places (in one, while held back).
  const old = setsToPrune(keptSets(shelf.sets, usable), clock.now() - LOCK_MARGIN_SECONDS).filter((set) => [...(shelf.sets.get(set) ?? [])].every((c) => sent.has(c)));
  try {
    // Outside first: what is still listed here is tried again the next night.
    if (outside !== null) for (const set of old) for (const component of shelf.sets.get(set) ?? []) for (const path of filesOf(shelf, set, component).toReversed()) await outside.hide(path);
  } catch (e) {
    tell(`all:${why(e, "outside sets could not be let go")}`);
    return result;
  }
  try {
    await removeSets(env.COPIES, shelf, old);
  } catch {
    tell(`all:${words("old sets could not be removed")}`);
    return result;
  }
  return { ...result, removed: old.length };
}
