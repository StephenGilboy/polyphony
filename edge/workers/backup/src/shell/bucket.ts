// The bucket: putting a copy in, and reading back what is there.
import { BackupError, type Candidate, type CopyFile, type Environment, type FoundPart, type IndexVerifier, indexPath, missingPart, setTime, verifyIndex } from "@polyphony/backup";

/** The parts of an R2 binding this uses, declared here rather than pulling in @cloudflare/workers-types. */
interface Stored {
  readonly key: string;
  readonly size: number;
  readonly checksums: { readonly sha256?: ArrayBuffer };
}
export interface CopiesBucket {
  put(key: string, value: Uint8Array, options: { sha256: ArrayBuffer; onlyIf: { etagDoesNotMatch: string } }): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ readonly objects: readonly Stored[]; readonly truncated: boolean; readonly cursor?: string }>;
  head(key: string): Promise<Stored | null>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(keys: string[]): Promise<void>;
}

const FILE = /^sets\/([^/]+)\/([^/]+)\/(?:index\.json|\d{1,2}-[a-z][a-z0-9-]{0,31}\.age)$/;
const DELETE_AT_ONCE = 1000;

/** Puts one file of a copy where it says, once it is in that copy's own place. R2 checks the hash and keeps it. */
export async function putFile(bucket: CopiesBucket, set: string, component: string, file: CopyFile): Promise<void> {
  const place = FILE.exec(file.path);
  if (place?.[1] !== set || place[2] !== component) throw new BackupError("a file is not in its own copy's place");
  const sha256 = await crypto.subtle.digest("SHA-256", file.bytes as BufferSource);
  // Nothing is ever written over, locked or not.
  if ((await bucket.put(file.path, file.bytes, { sha256, onlyIf: { etagDoesNotMatch: "*" } })) === null) throw new BackupError("a file of this copy is there already");
}

export interface Shelf {
  /** Every set, and the components with any file in it. */
  readonly sets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly files: ReadonlyMap<string, Stored>;
}

export async function readShelf(bucket: CopiesBucket): Promise<Shelf> {
  const sets = new Map<string, Set<string>>();
  const files = new Map<string, Stored>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: "sets/", ...(cursor === undefined ? {} : { cursor }) });
    for (const o of page.objects) {
      files.set(o.key, o);
      const [, set = "", component = ""] = o.key.split("/");
      if (setTime(set) !== null) sets.set(set, (sets.get(set) ?? new Set()).add(component));
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return { sets, files };
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/** Every copy of a component in the bucket, each judged by its signed index and the hashes R2 checked when its parts came in. */
export async function readCopies(bucket: CopiesBucket, shelf: Shelf, component: string, environment: Environment, verifiers: readonly IndexVerifier[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const [set, components] of shelf.sets) {
    if (!components.has(component)) continue;
    const file = await bucket.get(indexPath(set, component));
    if (file === null) {
      out.push({ set, refused: "it has no index" });
      continue;
    }
    try {
      const index = await verifyIndex(new Uint8Array(await file.arrayBuffer()), verifiers, { environment, component, set });
      const found = new Map<string, FoundPart>();
      for (const [key, o] of shelf.files) {
        if (!key.startsWith(`sets/${set}/${component}/`)) continue;
        const sha256 = o.checksums?.sha256 ?? (await bucket.head(key))?.checksums.sha256;
        if (sha256 !== undefined) found.set(key, { bytes: o.size, sha256: hex(sha256) });
      }
      const missing = missingPart(index, found);
      out.push(missing === null ? { set, index } : { set, index, refused: missing });
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      out.push({ set, refused: e.message });
    }
  }
  return out;
}

const isIndex = (path: string) => path.endsWith("/index.json");

/** A copy's files, its index last. */
export function filesOf(shelf: Shelf, set: string, component: string): string[] {
  const all = [...shelf.files.keys()].filter((k) => k.startsWith(`sets/${set}/${component}/`));
  return [...all.filter((k) => !isIndex(k)), ...all.filter(isIndex)];
}

export async function readFile(bucket: CopiesBucket, path: string): Promise<Uint8Array> {
  const file = await bucket.get(path);
  if (file === null) throw new BackupError("a file of this copy is gone");
  return new Uint8Array(await file.arrayBuffer());
}

/** Removes whole sets, their indexes first, so one that is stopped half-way is no longer a copy. */
export async function removeSets(bucket: CopiesBucket, shelf: Shelf, sets: readonly string[]): Promise<void> {
  const keys = [...shelf.files.keys()].filter((k) => sets.includes(k.split("/")[1] ?? ""));
  for (const group of [keys.filter(isIndex), keys.filter((k) => !isIndex(k))]) {
    for (let i = 0; i < group.length; i += DELETE_AT_ONCE) await bucket.delete(group.slice(i, i + DELETE_AT_ONCE));
  }
}
