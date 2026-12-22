// What is inside a sealed part: one store's data, or the component's secrets.
import type { D1Part } from "./d1.ts";
import { BackupError } from "./error.ts";

export interface KvEntry {
  readonly key: string;
  readonly value: string;
  readonly metadata?: unknown;
  /** Unix seconds. */
  readonly expiration?: number;
}
export interface R2Entry {
  readonly key: string;
  readonly value: string;
  readonly http?: Readonly<Record<string, string>>;
  readonly custom?: Readonly<Record<string, string>>;
}
export interface KvPart {
  readonly v: 1;
  readonly kind: "kv";
  readonly store: string;
  readonly entries: readonly KvEntry[];
}
export interface R2Part {
  readonly v: 1;
  readonly kind: "r2";
  readonly store: string;
  readonly entries: readonly R2Entry[];
}
export interface SecretsPart {
  readonly v: 1;
  readonly kind: "secrets";
  readonly store: typeof SECRETS;
  readonly values: Readonly<Record<string, string>>;
}
export type Part = D1Part | KvPart | R2Part | SecretsPart;

/** The part that holds a component's generated secrets; no store may take the name. */
export const SECRETS = "secrets";
/** KV refuses a key that expires sooner than this. */
export const KV_MIN_SECONDS = 60;

export function encodePart(part: Part): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(part));
}

/** Reads an opened part, which must be the store the signed index says it is. */
export function decodePart(bytes: Uint8Array, expected: { readonly store: string; readonly kind: Part["kind"] }): Part {
  let part: unknown;
  try {
    part = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new BackupError("a part is not JSON");
  }
  const p = part as Partial<Part> | null;
  if (p?.v !== 1 || p.kind !== expected.kind || p.store !== expected.store) throw new BackupError("a part is not the store its index names");
  return p as Part;
}

/** The entries worth putting back at `now`: one that has expired since the copy stays gone. */
export function liveEntries(part: KvPart, now: number): KvEntry[] {
  return part.entries.filter((e) => e.expiration === undefined || e.expiration > now + KV_MIN_SECONDS);
}
