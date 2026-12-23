// What a data Worker's `Backup` entrypoint does (OPS-0005): hands its own
// sealed copy to the `backup` Worker, one file at a time, because an RPC
// message is capped and a Worker's memory is small. A failure is an answer,
// not an exception, so the only words that cross are a BackupError's.
import type { Environment } from "../domain/copy-index.ts";
import type { Declaration } from "../domain/declaration.ts";
import { BackupError } from "../domain/error.ts";
import type { Described } from "../domain/judge.ts";
import { type CopyFile, copyComponent } from "./copy.ts";
import { parseSettings, parseSigner } from "./keys.ts";

export type NextFile = { readonly file: CopyFile } | { readonly done: true } | { readonly failed: string };
/** Each call gives the next file, the signed index last. After `done` or `failed` there is nothing more. */
export type CopyReader = () => Promise<NextFile>;

/** The RPC methods of a `Backup` entrypoint. */
export interface BackupEntrypoint {
  describe(): Promise<Described>;
  copy(set: string): Promise<CopyReader>;
}

export function describeCopies(d: Declaration): Described {
  return { component: d.component, stores: d.stores.map((s) => ({ store: s.store, mayBeEmpty: s.mayBeEmpty === true })) };
}

/** Nothing the Worker holds is read until the first call. */
export function copyReader(declaration: Declaration, env: Readonly<Record<string, unknown>>, set: string): CopyReader {
  async function* files() {
    const { commit, recipients, resources } = parseSettings(env["BACKUP_SETTINGS"]);
    const signer = await parseSigner(env["BACKUP_SIGNING_KEY"]);
    yield* copyComponent({
      declaration,
      env,
      resources: Object.fromEntries(declaration.stores.flatMap((s) => (Object.hasOwn(resources, s.binding) ? [[s.store, resources[s.binding] ?? ""]] : []))),
      environment: env["POLYPHONY_ENVIRONMENT"] as Environment,
      commit,
      set,
      now: Math.floor(Date.now() / 1000),
      recipients,
      signer,
    });
  }
  const copy = files();
  return async () => {
    try {
      const next = await copy.next();
      return next.done === true ? { done: true } : { file: next.value };
    } catch (e) {
      return { failed: e instanceof BackupError ? e.message : "an unexpected error" };
    }
  };
}
