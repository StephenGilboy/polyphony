// Bringing a component's copy back from Backblaze into the environment's
// bucket (OPS-0005 PR 6d, D-399), when that bucket has none a deploy can use.
//
// Whoever holds the `backup` Worker's Backblaze key can add any file there and
// hide ours, but can't delete one. So every version of a file counts, hidden or
// not, and none is taken at its word: an index counts only if its component
// signed it, and a part only if it has the hash that index names.
import { BackupError, chooseCopy, describeCopies, indexPath, partPath, setTime, sha256, verifyIndex } from "../../../../edge/packages/backup/src/index.ts";
import { backblaze, listVersions, patiently } from "./backblaze.mjs";
import { NO_INDEX, day } from "./copies.mjs";
import { READ_KEY, isOutsideKey } from "./outside-key.mjs";
import { alsoOpened } from "./last-step.mjs";
import { openSecrets, openStores, openable } from "./restore.mjs";

/** An index is about two kilobytes, so a larger file is none, and isn't fetched. */
const INDEX_BYTES = 64 * 1024;
const SETS_AT_ONCE = 8;

/** Opens the environment's bucket at Backblaze with the key that reads it. -> { files, read(id) }: every version of each file, oldest first. */
export async function openOutside(key, { fetchImpl = globalThis.fetch, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  if (!isOutsideKey(key)) throw new Error(`${READ_KEY} is not set, or isn't a Backblaze application key as <key id>:<key>; run development/scripts/backup/outside-store.sh`);
  const store = await patiently(() => backblaze(key, fetchImpl), wait);
  if (store.buckets?.length !== 1) throw new Error(`${READ_KEY} is not a key for one bucket`);
  return { files: await listVersions(store, store.buckets[0], wait), read: (id) => patiently(() => store.download(id), wait) };
}

/** One copy as it lies at Backblaze: its index, with the bytes it was read from, or why there is none. */
async function candidateOf(outside, set, place, verifiers) {
  let refused = NO_INDEX;
  for (const v of outside.files.get(indexPath(set, place.component)) ?? []) {
    if (v.size > INDEX_BYTES) continue;
    const bytes = await outside.read(v.id);
    try {
      const index = await verifyIndex(bytes, verifiers, { ...place, set });
      const missing = index.parts.find((p, i) => !(outside.files.get(partPath(set, place.component, i, p.store)) ?? []).some((x) => x.size === p.bytes));
      return { set, index, bytes, ...(missing === undefined ? {} : { refused: `${missing.store} is missing` }) };
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      refused = e.message;
    }
  }
  return { set, refused };
}

/** Every file of a copy by its path, each part the version that was signed, and the index last. */
async function filesOf(outside, { set, index, bytes }) {
  const out = new Map();
  for (const [i, p] of index.parts.entries()) {
    const path = partPath(set, index.component, i, p.store);
    for (const v of outside.files.get(path)) {
      if (v.size !== p.bytes) continue;
      const found = await outside.read(v.id);
      if ((await sha256(found)) !== p.sha256) continue;
      out.set(path, found);
      break;
    }
    if (!out.has(path)) throw new BackupError(`${p.store} was altered`);
  }
  return out.set(indexPath(set, index.component), bytes);
}

/**
 * Puts the newest usable copy of a component into the bucket, by the rules a
 * restore uses, and changes nothing else. `only` is the one copy that will do,
 * when a restore has begun; `stores` (their declarations) and `keys` are what
 * has to open; `bucket` is Cloudflare's ({ files, get, put }).
 * -> { set, added: how many files the bucket hadn't, passedOver: the newer ones
 * and why }, or { none: why }.
 */
export async function bringIn(declaration, { environment, outside, bucket, verifiers, openers, passOver = [], only, stores, keys }) {
  const { component } = declaration;
  const sets = [...new Set([...outside.files.keys()].map((k) => k.split("/")).filter(([, set = "", c]) => c === component && setTime(set) !== null && (only === undefined || set === only)).map(([, set]) => set))];
  const found = [];
  for (let i = 0; i < sets.length; i += SETS_AT_ONCE) found.push(...(await Promise.all(sets.slice(i, i + SETS_AT_ONCE).map((set) => candidateOf(outside, set, { environment, component }, verifiers)))));
  let left = openable(found.map((c) => (passOver.includes(c.set) && !("refused" in c) ? { ...c, refused: "passed-over.json lists it" } : c)), openers);
  for (;;) {
    const { chosen, passedOver } = chooseCopy(describeCopies(declaration), left);
    if (chosen === null) return { none: passedOver.length === 0 ? "it has no copy there" : passedOver.map((p) => `${day(p.set)}: ${p.reason}`).join("; ") };
    try {
      const files = await filesOf(outside, left.find((c) => c.set === chosen.set));
      const get = async (path) => files.get(path) ?? null;
      if (keys) await openSecrets(declaration, chosen, openers.keys, get);
      await openStores(alsoOpened(declaration, stores.filter((s) => chosen.parts.some((p) => p.store === s.store && p.count > 0)), chosen), chosen, openers.keys, get);
      let added = 0;
      for (const [path, bytes] of files) {
        const there = bucket.files.has(path) ? await bucket.get(path) : null;
        if (there !== null && Buffer.compare(there, bytes) === 0) continue;
        await bucket.put(path, bytes);
        added += 1;
      }
      return { set: chosen.set, added, passedOver };
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      left = left.map((c) => (c.set === chosen.set ? { ...c, refused: e.message } : c));
    }
  }
}
