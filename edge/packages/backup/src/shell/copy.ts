// A component's copy of itself: each store read, sealed and handed over in
// turn, then the signed index that makes them a copy. Any failure throws
// before the index, so half a copy is never one.
import type { CopyIndex, Environment, IndexedPart } from "../domain/copy-index.ts";
import type { Declaration } from "../domain/declaration.ts";
import { BackupError } from "../domain/error.ts";
import { type Part, SECRETS, encodePart } from "../domain/part.ts";
import { acceptsSet, indexPath, partPath } from "../domain/set.ts";
import { type IndexSigner, type RecoveryRecipient, seal, sha256, signIndex } from "./seal.ts";
import { type D1Source, type KvSource, type R2Source, type Read, readD1, readKv, readR2 } from "./stores.ts";

export interface CopyRequest {
  readonly declaration: Declaration;
  /** The Worker's bindings and secrets. */
  readonly env: Readonly<Record<string, unknown>>;
  /** Each store's own identity (a D1 or KV id, a bucket's name), by store name. */
  readonly resources: Readonly<Record<string, string>>;
  readonly environment: Environment;
  readonly commit: string;
  readonly set: string;
  /** The Worker's own clock, in Unix seconds. */
  readonly now: number;
  readonly recipients: readonly RecoveryRecipient[];
  readonly signer: IndexSigner;
  readonly startedEmpty?: readonly string[];
}
export interface CopyFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  /** The store is over half the most a copy can read. */
  readonly nearLimit: boolean;
}

interface Source {
  readonly store: string;
  readonly kind: Part["kind"];
  readonly resource: string | undefined;
  readonly read: () => Promise<Read<Part>>;
}

function readSecrets(d: Declaration, env: CopyRequest["env"]): Read<Part> {
  const values = d.secrets.map((name): [string, string] => {
    const value = env[name];
    if (typeof value !== "string" || value === "") throw new BackupError(`${name} is not set`);
    return [name, value];
  });
  return { part: { v: 1, kind: "secrets", store: SECRETS, values: Object.fromEntries(values) }, count: values.length, nearLimit: false };
}

function read(s: Declaration["stores"][number], env: CopyRequest["env"], now: number): Promise<Read<Part>> {
  const binding = env[s.binding];
  if (binding == null) throw new BackupError(`${s.binding} is not bound`);
  if (s.kind === "d1") return readD1(s, binding as D1Source);
  return s.kind === "kv" ? readKv(s, binding as KvSource, now) : readR2(s, binding as R2Source);
}

/** The copy's files in order, the signed index last. One store is held in memory at a time. */
export async function* copyComponent(r: CopyRequest): AsyncGenerator<CopyFile, void, void> {
  const d = r.declaration;
  if (!acceptsSet(r.set, r.now)) throw new BackupError("the set isn't for now");
  const parts: IndexedPart[] = [];
  const sources: readonly Source[] = [
    ...d.stores.map((s) => ({ store: s.store, kind: s.kind, resource: r.resources[s.store], read: () => read(s, r.env, r.now) })),
    ...(d.secrets.length === 0 ? [] : [{ store: SECRETS, kind: SECRETS, resource: "", read: async () => readSecrets(d, r.env) } satisfies Source]),
  ];
  for (const [order, s] of sources.entries()) {
    if (s.resource === undefined || (s.resource === "" && s.kind !== "secrets")) throw new BackupError(`${s.store}: its identity is not set`);
    const { part, count, nearLimit } = await s.read();
    const bytes = await seal(encodePart(part), r.recipients);
    parts.push({ store: s.store, kind: s.kind, resource: s.resource, count, bytes: bytes.length, sha256: await sha256(bytes) });
    yield { path: partPath(r.set, d.component, order, s.store), bytes, nearLimit };
  }
  const index: CopyIndex = {
    v: 1,
    environment: r.environment,
    component: d.component,
    set: r.set,
    madeAt: r.now,
    commit: r.commit,
    sealedTo: r.recipients.map((k) => k.id),
    startedEmpty: r.startedEmpty ?? [],
    parts,
  };
  yield { path: indexPath(r.set, d.component), bytes: await signIndex(index, r.signer), nearLimit: false };
}
