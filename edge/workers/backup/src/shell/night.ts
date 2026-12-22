// One night's run (OPS-0005, plan section 2): ask each data Worker for its
// copy, put it in the bucket, judge what is there, remove what is too old.
// One component's failure never stops another's copy.
import { BackupError, type BackupEntrypoint, type Described, type Environment, parseVerifiers, setIdAt, setsToPrune } from "@polyphony/backup";
import { type Alert, judgeTonight, keptSets, words } from "../domain/night.ts";
import { type CopiesBucket, putFile, readCopies, readShelf, removeSets } from "./bucket.ts";

/** Each component that is copied, and the binding to its `Backup` entrypoint. */
export const SOURCES = { fermata: "FERMATA", "motif-fugue": "MOTIF_FUGUE", "motif-repertoire": "MOTIF_REPERTOIRE", "motif-tonic": "MOTIF_TONIC" } as const;
type Component = keyof typeof SOURCES;

export type BackupEnv = Readonly<Record<(typeof SOURCES)[Component], BackupEntrypoint>> & {
  readonly COPIES: CopiesBucket;
  readonly POLYPHONY_ENVIRONMENT: Environment;
  readonly BACKUP_VERIFYING_KEYS: string;
};
export interface Clock {
  /** Unix seconds. */
  now(): number;
  wait(ms: number): Promise<void>;
}
export interface Night {
  readonly copied: number;
  readonly removed: number;
  readonly alerts: readonly Alert[];
}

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

export async function runNight(env: BackupEnv, clock: Clock): Promise<Night> {
  const alerts: Alert[] = [];
  const copied = new Map<Component, Copied>();
  const attempt = async (components: readonly Component[], last: boolean): Promise<Component[]> => {
    const failed: Component[] = [];
    for (const c of components) {
      try {
        copied.set(c, await takeCopy(env, c, clock));
      } catch (e) {
        failed.push(c);
        if (last) alerts.push(`${c}:${words(e instanceof BackupError ? e.message : "copy failed unexpectedly")}`);
      }
    }
    return failed;
  };
  const again = await attempt(Object.keys(SOURCES) as Component[], false);
  if (again.length > 0) {
    await clock.wait(RETRY_AFTER_MS);
    await attempt(again, true);
  }

  const verifiers = await parseVerifiers(env.BACKUP_VERIFYING_KEYS);
  const shelf = await readShelf(env.COPIES);
  const usable = new Map<string, string | null>();
  for (const [component, { set, described, nearLimit }] of copied) {
    const judged = judgeTonight(described, await readCopies(env.COPIES, shelf, component, env.POLYPHONY_ENVIRONMENT, verifiers), set);
    usable.set(component, judged.usable);
    alerts.push(...judged.alerts, ...(nearLimit ? [`${component}:${words("over half the size limit")}`] : []));
  }
  const old = setsToPrune(keptSets(shelf.sets, usable), clock.now() - LOCK_MARGIN_SECONDS);
  await removeSets(env.COPIES, shelf, old);
  return { copied: copied.size, removed: old.length, alerts };
}
