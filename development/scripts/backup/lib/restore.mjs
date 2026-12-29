// Giving a component back what it lost (OPS-0005). A component that is being
// restored carries a restore marker inside its own storage, written before
// anything else and taken off after its Worker is deployed with the old keys.
// So a run that stops anywhere is finished by the next one, from the same
// copy, and no key is made for it until then.
//
// No declaration names the marker, so while it is there the component's
// nightly copy fails and no half-restored store is ever copied.
import { BackupError, SECRETS, decodePart, open, partPath, setTime, sha256 } from "../../../../edge/packages/backup/src/index.ts";
import { checkLoadable } from "./load.mjs";
import { parseRecipients, parseRecoveryKeys } from "./recovery-keys.mjs";

/**
 * The recovery keys that open copies for this job: the ids a copy may be
 * sealed to, and the keys themselves where the job holds the secret. A job that may not
 * hold it (production-plan) judges by GitHub's public half; one that should
 * and has none, or a damaged one, opens nothing.
 */
export function openersOf({ recoveryKey, recipients }) {
  if (recoveryKey === undefined) return { ids: (parseRecipients(recipients) ?? []).map((r) => r.id).filter((id) => id.startsWith("github-")) };
  const keys = parseRecoveryKeys(recoveryKey) ?? [];
  return { ids: keys.map((k) => k.id), keys };
}

const SEALED_TO_NONE = "it is sealed to no recovery key this job may use";

/** The candidates, each that none of these keys opens refused, with its index kept: what it signs for still counts. */
export const openable = (candidates, { ids }) =>
  candidates.map((c) => ("refused" in c || c.index.sealedTo.some((id) => ids.includes(id)) ? c : { ...c, refused: SEALED_TO_NONE }));

/** One part of a component's copy as it lies there, sealed, with the hash the index signs. Throws a BackupError, which quotes nothing. */
async function readPart(index, store, get) {
  const what = store === SECRETS ? "keys" : `${store} part`;
  const order = index.parts.findIndex((p) => p.store === store);
  const bytes = order < 0 ? null : await get(partPath(index.set, index.component, order, store));
  if (bytes === null) throw new BackupError(`its ${what} ${store === SECRETS ? "are" : "is"} missing`);
  if ((await sha256(bytes)) !== index.parts[order].sha256) throw new BackupError(`its ${what} ${store === SECRETS ? "were" : "was"} altered`);
  return bytes;
}

/** Throws unless these parts are the ones that were signed: as far as a job without the recovery key can tell whether a copy can be used. */
export async function checkSealed(stores, index, get) {
  for (const store of stores) await readPart(index, store, get);
}

/** The same part, opened in memory. */
async function openPart(index, store, kind, keys, get) {
  const bytes = await readPart(index, store, get);
  const key = keys.find((k) => index.sealedTo.includes(k.id));
  if (key === undefined) throw new BackupError(SEALED_TO_NONE);
  return decodePart(await open(bytes, key.identity), { store, kind });
}

/** The generated secrets in a component's copy, by name. Throws unless every one its declaration seals is there. */
export async function openSecrets(declaration, index, keys, get) {
  if (declaration.secrets.length === 0) return {};
  const { values } = await openPart(index, SECRETS, "secrets", keys, get);
  const lacks = declaration.secrets.filter((n) => typeof values[n] !== "string" || values[n] === "");
  if (lacks.length > 0) throw new BackupError(`it lacks ${lacks.join(", ")}`);
  return Object.fromEntries(declaration.secrets.map((n) => [n, values[n]]));
}

/** What the copy holds of some of a component's stores (their declarations), by store. Throws for one that couldn't be loaded whole. */
export async function openStores(stores, index, keys, get) {
  const out = new Map();
  for (const s of stores) {
    const part = await openPart(index, s.store, s.kind, keys, get);
    checkLoadable(s, part);
    out.set(s.store, part);
  }
  return out;
}

/** A marker as it was stored. Throws for one that doesn't read: nobody but the deploy writes it, so guessing could cost data. */
export function parseMarker(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    // Said below, without the text.
  }
  const isStore = (s) => typeof s?.store === "string" && typeof s.resource === "string" && (s.createdAt === undefined || Number.isInteger(s.createdAt));
  if (m?.v !== 1 || typeof m.set !== "string" || setTime(m.set) === null || !["loading", "loaded", "settled"].includes(m.stage) || !Array.isArray(m.stores) || !m.stores.every(isStore)) throw new BackupError("its restore marker can't be read");
  return m;
}

/**
 * The marker a restore starts with. `stores` are those to load, each
 * { store, kind, resource, createdAt?, workerBound }; with none, only the
 * keys are given back, and there is nothing to load. A KV that a deployed
 * Worker is already bound to is refused: a later run takes `loading` beside a
 * bound Worker for an old answer of a KV that is loaded, which holds only
 * while no load ever starts there. `keys` is false when the Worker keeps
 * the keys it has, since nothing that was lost was written with them.
 */
export function newMarker(set, stores = [], { keys = true } = {}) {
  const served = stores.find((s) => s.kind === "kv" && s.workerBound);
  if (served !== undefined) throw new BackupError(`${served.store}: a Worker is already bound to it, so nothing is loaded into it`);
  return { v: 1, set, stage: stores.length === 0 ? "loaded" : "loading", ...(keys ? {} : { keys: false }), stores: stores.map(({ store, resource, createdAt }) => ({ store, resource, ...(createdAt === undefined ? {} : { createdAt }) })) };
}
