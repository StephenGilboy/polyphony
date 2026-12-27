// A component's copy of itself: each store read, sealed and handed over in
// turn, then the signed index that makes them a copy. Any failure throws
// before the index, so half a copy is never one.
import type { CopyIndex, Environment, IndexedPart } from "../domain/copy-index.ts";
import { type D1Part, floorIn } from "../domain/d1.ts";
import type { Declaration } from "../domain/declaration.ts";
import { BackupError, TooLarge } from "../domain/error.ts";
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
  /** It may be left out when it is too large. */
  readonly spare: boolean;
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

/** A store's own error could quote anything, so only its code leaves here (`D1_ERROR`, `10058`). */
function storeError(store: string, e: unknown): BackupError {
  if (e instanceof BackupError) return e;
  const code = e instanceof Error ? /\b(?:D1_[A-Z_]{1,40}|[1-9]\d{2,4})\b/.exec(e.message)?.[0] : undefined;
  return new BackupError(`${store}: could not be read${code === undefined ? "" : ` (${code})`}`);
}

/** The keys of `d`'s stores that a D1 part's floors say were once there, as `<store>/<key>`. */
const onceThere = (d: Declaration, part: D1Part) =>
  d.stores.flatMap((s) => (s.kind === "d1" ? [] : (s.pointers ?? []).flatMap((p) => (p.floor?.store === part.store && floorIn(part, p.floor.table) > 0 ? [`${s.store}/${p.key}`] : []))));

/** The copy's files in order, the signed index last. One store is held in memory at a time. */
export async function* copyComponent(r: CopyRequest): AsyncGenerator<CopyFile, void, void> {
  const d = r.declaration;
  if (!acceptsSet(r.set, r.now)) throw new BackupError("the set isn't for now");
  const parts: IndexedPart[] = [];
  const tooLarge: string[] = [];
  const once: string[] = [];
  const sources: readonly Source[] = [
    ...d.stores.map((s) => ({ store: s.store, kind: s.kind, resource: r.resources[s.store], read: async () => read(s, r.env, r.now), spare: s.kind !== "d1" && s.spareWhenTooLarge === true && s.mayBeEmpty === true })),
    ...(d.secrets.length === 0 ? [] : [{ store: SECRETS, kind: SECRETS, resource: "", read: async () => readSecrets(d, r.env), spare: false } satisfies Source]),
  ];
  for (const s of sources) {
    if (s.resource === undefined || (s.resource === "" && s.kind !== "secrets")) throw new BackupError(`${s.store}: its identity is not set`);
    let got: Read<Part>;
    try {
      got = await s.read();
    } catch (e) {
      if (!(s.spare && e instanceof TooLarge)) throw storeError(s.store, e);
      tooLarge.push(s.store);
      continue;
    }
    const { part, count, nearLimit } = got;
    if (part.kind === "d1") once.push(...onceThere(d, part));
    // Such a copy would count as good, and the older ones that hold what was lost would go.
    if ((part.kind === "kv" || part.kind === "r2") && once.some((k) => k.startsWith(`${s.store}/`) && !part.entries.some((e) => k === `${s.store}/${e.key}`))) {
      throw new BackupError(`${s.store} lost an index it once had`);
    }
    const bytes = await seal(encodePart(part), r.recipients);
    parts.push({ store: s.store, kind: s.kind, resource: s.resource, count, bytes: bytes.length, sha256: await sha256(bytes) });
    yield { path: partPath(r.set, d.component, parts.length - 1, s.store), bytes, nearLimit };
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
    tooLarge,
    parts,
  };
  yield { path: indexPath(r.set, d.component), bytes: await signIndex(index, r.signer), nearLimit: false };
}
