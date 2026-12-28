// What a component says about its own data (OPS-0005): its stores in the
// order they are copied, what is left out and why, and which generated
// secrets its data can't be used without. The component owns this; the
// package only reads it.
import { BackupError } from "./error.ts";

/** Names (tables, key prefixes, secrets) that are not copied, each with its reason. */
export type LeftOut = Readonly<Record<string, string>>;

interface Common {
  /** The store's name in part names and in the signed index. */
  readonly store: string;
  /** The Worker's binding for it. */
  readonly binding: string;
  /** It may be empty in good health, so an empty copy of it is never a sign of a loss. */
  readonly mayBeEmpty?: true;
  /** Copied only so that a person can look at it: a restore never puts it back. */
  readonly neverRestored?: true;
}

export interface D1Store extends Common {
  readonly kind: "d1";
  /** The tables whose rows are copied. Every table's definition is. */
  readonly tables: readonly string[];
  /** Copied tables whose rows a migration makes, so they say nothing about whether the store has data. */
  readonly seeded?: readonly string[];
  readonly leftOut: LeftOut;
}

/** A published item as a signed index lists it. Its slug is public. */
export interface ServedItem {
  readonly slug: string;
  readonly version: string;
}

/** A key whose value names others that must be in the same copy. It is read before the keys are listed. */
export interface Pointer {
  readonly key: string;
  /** The keys it names; throws for a value it can't read. */
  readonly targets: (value: string) => readonly string[];
  /**
   * Where the component keeps the highest generation of this key it has ever
   * accepted: the one row of a table in a D1 store declared before this one.
   * Above 0, the key was once there, so a store without it has lost it.
   */
  readonly floor?: {
    readonly store: string;
    readonly table: string;
    /** What a value of this key says: its generation, and what it serves. Throws for one it can't read. */
    readonly read: (value: string) => { readonly generation: number; readonly items: readonly ServedItem[] };
    /** The table, beside the floor's, with a row (`slug`, `version`) for each item ever served. */
    readonly history: string;
  };
}

/** KV and R2 hold UTF-8 text only: every writer here writes text. R2's copy refuses anything else; KV can't tell, and would copy it changed. */
export interface KeyedStore extends Common {
  readonly kind: "kv" | "r2";
  /** The keys that are copied. A key under neither these nor `leftOut` fails the copy. */
  readonly prefixes: readonly string[];
  readonly pointers?: readonly Pointer[];
  /**
   * When it is too large to read, it alone is left out, and the signed index
   * says so, instead of failing the component's whole copy. For a store that
   * strangers can fill and a restore can do without; it must be `mayBeEmpty`.
   */
  readonly spareWhenTooLarge?: true;
  readonly leftOut: LeftOut;
}

/** Whether a key is copied. Throws for one nobody decided about, naming at most its kind. */
export function isCopied(store: KeyedStore, key: string): boolean {
  if (store.prefixes.some((p) => key.startsWith(p))) return true;
  if (Object.keys(store.leftOut).some((p) => key.startsWith(p))) return false;
  throw new BackupError(`${store.store}: undeclared key ${/^[a-z-]{1,32}[:/]/.exec(key)?.[0] ?? "of an unknown kind"}`);
}

export type StoreDeclaration = D1Store | KeyedStore;

export interface Declaration {
  readonly component: string;
  readonly stores: readonly StoreDeclaration[];
  /** The generated secrets sealed into the copy, by the Worker's name for each. */
  readonly secrets: readonly string[];
  /** Every other secret the deploy gives this Worker, and why it isn't in the copy. */
  readonly secretsLeftOut: LeftOut;
}
