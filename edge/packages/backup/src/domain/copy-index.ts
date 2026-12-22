// The index of one component's copy: what the Worker signs. It holds no
// personal data and no key, so a job that can't open a part can still judge
// it.
import type { Part } from "./part.ts";
import { BackupError } from "./error.ts";
import { setTime } from "./set.ts";

export type Environment = "local" | "staging" | "production";

export interface IndexedPart {
  readonly store: string;
  readonly kind: Part["kind"];
  /** The store's own identity: a D1 or KV id, or a bucket's name. Empty for secrets. */
  readonly resource: string;
  /** Rows, keys, objects or secrets. For D1, rows a migration made don't count. */
  readonly count: number;
  /** The sealed part's size and hash. */
  readonly bytes: number;
  readonly sha256: string;
}

export interface CopyIndex {
  readonly v: 1;
  readonly environment: Environment;
  readonly component: string;
  readonly set: string;
  /** The Worker's own clock, in Unix seconds. */
  readonly madeAt: number;
  readonly commit: string;
  /** The ids of the recovery keys that open the parts. */
  readonly sealedTo: readonly string[];
  /** Stores the Owner chose to start empty: no older copy is ever used again. */
  readonly startedEmpty: readonly string[];
  /** Stores left out of this copy because they were too large to read. */
  readonly tooLarge: readonly string[];
  /** In the order they were copied, which is each part's place in its path. */
  readonly parts: readonly IndexedPart[];
}

/** The label the signature covers, so it can't pass as any other signature here. */
export const INDEX_LABEL = "polyphony/backup-index/v1";

export function indexSigningInput(kid: string, payload: string): Uint8Array {
  return new TextEncoder().encode(`${INDEX_LABEL}.${kid}.${payload}`);
}

const KINDS: readonly unknown[] = ["d1", "kv", "r2", "secrets"];
const ENVIRONMENTS: readonly unknown[] = ["local", "staging", "production"];
const isText = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);

function isPart(v: unknown): v is IndexedPart {
  const p = v as Partial<Record<keyof IndexedPart, unknown>> | null;
  return (
    typeof p === "object" && p !== null && isText(p.store) && KINDS.includes(p.kind) && isText(p.resource) && isCount(p.count) && isCount(p.bytes) && isText(p.sha256) && /^[0-9a-f]{64}$/.test(p.sha256)
  );
}

/** Reads a payload whose signature has been verified. */
export function parseIndex(payload: string): CopyIndex {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    throw new BackupError("the index is not JSON");
  }
  const i = value as Partial<Record<keyof CopyIndex, unknown>> | null;
  const ok =
    typeof i === "object" && i !== null && i.v === 1 && ENVIRONMENTS.includes(i.environment) && isText(i.component) && isText(i.set) && setTime(i.set) !== null &&
    isCount(i.madeAt) && isText(i.commit) && texts(i.sealedTo) && texts(i.startedEmpty) && texts(i.tooLarge) && Array.isArray(i.parts) && i.parts.every(isPart);
  if (!ok) throw new BackupError("the index is malformed");
  const index = value as CopyIndex;
  if (new Set(index.parts.map((p) => p.store)).size !== index.parts.length) throw new BackupError("the index names a store twice");
  return index;
}
