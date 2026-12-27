// Whether a component lost a store, or its Worker, with the data that only
// it had (OPS-0005). The deploy asks before it writes anything, and the
// production plan before the approval: a deploy that went on would start
// again with an empty store and new keys, and say nothing. It only reads.
//
// One loss needs no stop: a Worker that is gone while its data is there. The
// copy has the keys that data was written with, so the deploy is handed them
// for its next Worker (restore.mjs), and a restore that stopped half-way is
// handed over again until it is finished.
//
// Copies are read only when something looks wrong, so a broken backup never
// holds up a release of an environment that has lost nothing.
import { BackupError, chooseCopy, describeCopies, floorSql, judgeStore, judgingCopy, ownTables, parseVerifiers, quoteName, SCHEMA_SQL } from "../../../../edge/packages/backup/src/index.ts";
import { DECLARATIONS, NO_INDEX, STARTED, candidatesOf, day } from "./copies.mjs";
import { MARKER_KEY, MARKER_SQL, MARKER_TABLE } from "./marker.mjs";
import { newMarker, openSecrets, openable, parseMarker } from "./restore.mjs";

/** How long KV may go on giving an old answer; its list is asked again after it before "empty" is believed. */
export const KV_SETTLES_MS = 65_000;

const RUNBOOK = "See development/runbooks/restore.md.";
const GONE = { empty: true, missing: true, resource: "" };
const never = async () => false;

function boundTo(config, list, s, field) {
  const found = (config[list] ?? []).find((b) => b.binding === s.binding);
  if (typeof found?.[field] !== "string") throw new Error(`${s.binding} isn't bound in its Worker's config`);
  return found[field];
}

/**
 * How each kind of store is looked at: whether it is there and empty, its
 * identity, whether it holds anything the declaration copies (hasData), and
 * the keys its floors say were once there and aren't (lostKeys). `marker` is
 * the component's restore marker as stored, or null; it doesn't count as
 * something the store holds.
 */
const look = {
  async d1(s, config, { api }) {
    const id = boundTo(config, "d1_databases", s, "database_id");
    if ((await api.d1Name(id)) === null) return { ...GONE, hasData: never };
    const tables = ownTables(await api.d1Rows(id, SCHEMA_SQL)).map((t) => t.name);
    const there = tables.filter((t) => t !== MARKER_TABLE);
    const own = s.tables.filter((t) => there.includes(t) && !s.seeded?.includes(t));
    return {
      empty: there.length === 0,
      resource: id,
      marker: tables.includes(MARKER_TABLE) ? String((await api.d1Rows(id, MARKER_SQL))[0]?.marker) : null,
      hasData: async () => own.length > 0 && Number((await api.d1Rows(id, `SELECT ${own.map((t) => `EXISTS (SELECT 1 FROM ${quoteName(t)})`).join(" OR ")} AS found`))[0]?.found) === 1,
      // A table that a later migration adds has no floor yet.
      floor: async (table) => (there.includes(table) ? Number((await api.d1Rows(id, floorSql(table)))[0]?.floor ?? 0) : 0),
    };
  },
  async kv(s, config, { api, wait, worker }) {
    const id = boundTo(config, "kv_namespaces", s, "id");
    if ((await api.kvTitle(id)) === null) return { ...GONE, hasData: never };
    const ask = async () => ({ empty: (await api.kvKeys(id, "")).every((k) => k === MARKER_KEY), marker: await api.kvGet(id, MARKER_KEY) });
    let found = await ask();
    // A restore may have stopped here: its Worker isn't bound to this store yet, or has no keys yet. An old answer
    // that there is no marker would let a half-restored store be served, or new keys be made over its data.
    const { bound, whole } = await worker(id);
    if (found.empty || (found.marker === null && !(bound && whole))) {
      await wait(KV_SETTLES_MS);
      const again = await ask();
      found = { ...again, marker: again.marker ?? found.marker };
    }
    return { ...found, bound, resource: id, hasData: () => anyUnder(s, (p) => api.kvKeys(id, p)), has: async (key) => (await api.kvKeys(id, key)).includes(key) };
  },
  async r2(s, config, { api }) {
    const name = boundTo(config, "r2_buckets", s, "bucket_name");
    const createdAt = await api.r2MadeAt(name);
    if (createdAt === null) return { ...GONE, hasData: never };
    return { empty: (await api.r2Keys(name, "")).length === 0, resource: name, createdAt, hasData: () => anyUnder(s, (p) => api.r2Keys(name, p)), has: async (key) => (await api.r2Keys(name, key)).includes(key) };
  },
};

async function anyUnder(s, keys) {
  for (const p of s.prefixes) if ((await keys(p)).length > 0) return true;
  return false;
}

/** The keys that a store with something in it lacks, though the component's own floors say each was once there. */
async function lostKeys(s, live) {
  const out = [];
  if (live.get(s.store).empty) return out;
  for (const p of s.pointers ?? []) {
    const floor = p.floor === undefined ? undefined : live.get(p.floor.store)?.floor;
    if (floor !== undefined && (await floor(p.floor.table)) > 0 && !(await live.get(s.store).has(p.key))) out.push(p.key);
  }
  return out;
}

/** What a person can do about a lost store now, and which copy holds it. */
function wayBack(s, usable) {
  const undelete = s.kind === "d1" ? " First try Cloudflare's undelete, which loses nothing and works for 7 days after the deletion." : "";
  const { chosen, passedOver } = usable;
  if (chosen === null) return `${undelete} No copy of it can be restored: ${passedOver.map((p) => `${day(p.set)}: ${p.reason}`).join("; ")}.`;
  const held = (chosen.parts.find((p) => p.store === s.store)?.count ?? 0) > 0;
  return held ? `${undelete} The copy from ${day(chosen.set)} UTC has it.` : `${undelete} The copy from ${day(chosen.set)} UTC has nothing in it either, so nothing says whether it ever held data.`;
}

/** The keys for a Worker that is gone, from the newest copy that can be used and that this job can open. A job without the keys themselves only names the copy. */
async function keysFor(d, candidates, openers, get) {
  let left = candidates;
  for (;;) {
    const { chosen, passedOver } = chooseCopy(describeCopies(d), left);
    if (chosen === null || openers.keys === undefined) return { chosen, passedOver, secrets: {} };
    try {
      return { chosen, passedOver, secrets: await openSecrets(d, chosen, openers.keys, get) };
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      left = left.map((c) => (c.set === chosen.set ? { ...c, refused: e.message } : c));
    }
  }
}

const isSame = (found, named, madeAt) => found?.resource === named.resource && (found.createdAt === undefined || madeAt === undefined || found.createdAt <= madeAt);

/** Goes on with the restore that a component's marker names, from that copy and no other. -> { restore } or { problem } */
async function resume(d, first, live, { copies, openers, get }) {
  const name = d.component;
  try {
    const marker = parseMarker(live.get(first.store).marker);
    const from = `the copy of ${day(marker.set)} UTC`;
    // Beside a Worker that is bound to it, a KV's `loading` is an old answer: the Worker is deployed only once it is loaded, and no load starts on a store that has one.
    if (marker.stage === "loading" && live.get(first.store).bound !== true) return { problem: `${name}: a restore from ${from} stopped while its data was being loaded, and this deploy can't go on with that.` };
    const moved = marker.stores.find((s) => !isSame(live.get(s.store), s, s.createdAt));
    if (moved !== undefined) return { problem: `${name}: its restore marker names another ${moved.store} store than the one it has now, so it isn't followed.` };
    const named = openable(await copies(name), openers).find((c) => c.set === marker.set) ?? { refused: "it is gone" };
    if ("refused" in named) return { problem: `${name}: its restore marker names ${from}, which can't be used: ${named.refused}.` };
    const secrets = openers.keys === undefined || d.secrets.length === 0 ? {} : await openSecrets(d, named.index, openers.keys, get);
    return { restore: { component: name, marker: null, at: { kind: first.kind, resource: live.get(first.store).resource }, secrets }, line: `${name}: goes on with the restore from ${from}` };
  } catch (e) {
    if (!(e instanceof BackupError)) throw e;
    return { problem: `${name}: its restore can't go on: ${e.message}.` };
  }
}

async function judgeComponent(d, { environment, config, api, wait, rostered, prepared, copies, openers, get }) {
  const name = d.component;
  const script = `polyphony-${name}-${environment}`;
  const worker = async (id) => {
    const bindings = (await api.workerBindings(script)) ?? [];
    return { bound: bindings.some((b) => b.resource === id), whole: d.secrets.every((n) => bindings.some((b) => b.name === n)) };
  };
  // A store that may be empty (Fermata's client registrations and its safety log) never stops a deploy.
  const stores = d.stores.filter((s) => s.mayBeEmpty !== true);
  const live = new Map(await Promise.all(stores.map(async (s) => [s.store, await look[s.kind](s, config, { api, wait, worker })])));
  const lines = [];
  const problems = [];
  for (const s of stores) {
    const keys = await lostKeys(s, live);
    if (keys.length > 0) problems.push(`${name}'s ${s.store} store has lost ${keys.join(" and ")}, though something else is in it. No deploy may write over it, so every deploy to ${environment} waits until it is put right.`);
  }
  const empty = stores.filter((s) => live.get(s.store).empty);
  // Each component keeps its marker in its first store, whatever is being restored.
  const first = stores[0];
  const marked = typeof live.get(first.store).marker === "string";
  let restore;
  if (marked) {
    const found = await resume(d, first, live, { copies, openers, get });
    if (found.problem !== undefined) problems.push(found.problem);
    // A held Worker isn't deployed, so its restore waits, marker and all, for the run that does.
    else if (!prepared) restore = found.restore;
    if (found.line !== undefined) lines.push(prepared ? `${name}: a restore waits for its Worker, which this run doesn't deploy` : found.line);
  }
  // Without its Worker, a component's generated secrets are gone too. One that seals none has lost nothing by it,
  // a held one has no Worker to lose, and a restore that is under way brings them back.
  const workerGone = !prepared && !marked && d.secrets.length > 0 && (await api.workerMadeAt(script)) === null;
  if (empty.length === 0 && !workerGone) return { lines, problems, restore };

  const candidates = openable(await copies(name), openers);
  const described = describeCopies(d);
  const judging = judgingCopy(described, candidates);
  const usable = chooseCopy(described, candidates);
  if (judging === null) {
    const what = [...empty.map((s) => `its ${s.store} store is empty`), ...(workerGone ? ["its Worker is gone"] : [])].join(" and ");
    // An index that is there and can't be used is a copy someone made: not a first install.
    const refused = usable.passedOver.filter((p) => p.reason !== NO_INDEX);
    if (rostered || refused.length > 0) problems.push(`${name}: ${what}, and there is no copy to compare it with${refused.length > 0 ? ` (${refused.map((p) => `${day(p.set)}: ${p.reason}`).join("; ")})` : ""}, so whether it lost data can't be told.`);
    else lines.push(`${name}: ${what}, and it has never had a copy: a first install, nothing to restore`);
    return { lines, problems, restore };
  }
  for (const s of empty) {
    const found = live.get(s.store);
    const state = judgeStore(found, judging, s.store);
    const startedEmpty = candidates.some((c) => c.index?.startedEmpty.includes(s.store)) && judging.parts.find((p) => p.store === s.store)?.count === 0;
    if (state === "lost" && !startedEmpty) problems.push(`${name}'s ${s.store} store is lost: ${found.missing ? "it is gone" : "a new, empty one is in its place"}.${wayBack(s, usable)}`);
    else lines.push(`${name}: its ${s.store} store is empty and ${state === "emptied" ? "is the one its copies name, so it wasn't lost" : state === "lost" ? "was started empty" : "is newer than its copies"}; left alone`);
  }
  if (workerGone && (await Promise.all(stores.map((s) => live.get(s.store).hasData()))).includes(true)) {
    const { chosen, passedOver, secrets } = await keysFor(d, candidates, openers, get);
    // The keys are the right ones only for the stores the copy was made of.
    const other = stores.find((s) => {
      const named = chosen?.parts.find((p) => p.store === s.store);
      return named !== undefined && !live.get(s.store).empty && !isSame(live.get(s.store), named, chosen.madeAt);
    });
    const gone = `${name}'s Worker is gone while its data is there, and a new one would get new keys, which its data can't be used with.`;
    if (chosen === null) problems.push(`${gone} No copy that can be restored has the old ones${passedOver.length > 0 ? `: ${passedOver.map((p) => `${day(p.set)}: ${p.reason}`).join("; ")}` : ""}.`);
    else if (other !== undefined) problems.push(`${gone} The copy from ${day(chosen.set)} UTC is of another ${other.store} store than the one it has now, so its keys may not be the right ones.`);
    else if (problems.length > 0) problems.push(`${gone} The copy from ${day(chosen.set)} UTC has the old ones, once the rest is put right.`);
    else {
      restore = { component: name, marker: newMarker(chosen.set), at: { kind: first.kind, resource: live.get(first.store).resource }, secrets };
      lines.push(`${name}: its Worker is gone while its data is there; the new one gets its old keys back, from the copy of ${day(chosen.set)} UTC`);
    }
  }
  return { lines, problems, restore };
}

/**
 * What the components of one environment have lost. configOf(component) is
 * the Worker's own level of its config, with real ids; `roster` is the
 * components that have had a good copy (started.json), for which no copy at
 * all is never a first install; `prepared` those of `components` that this
 * run migrates and doesn't deploy; `openers` the recovery keys that count
 * (restore.mjs, openersOf). -> { lines, problems, restores }: the first two
 * hold components, stores and times only, since they go to a public log. A
 * restore is { component, marker, at, secrets }: the marker to write, or null
 * for one that is there already, where it lives, and the opened keys, which
 * go nowhere but into the new Worker.
 */
export async function findLosses({ environment, components, configOf, api, verifyingKeys, openers, prepared = [], roster = STARTED[environment] ?? [], declarations = DECLARATIONS, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  const bucketName = `polyphony-backup-${environment}`;
  let shelf;
  const copies = async (component) => {
    // Read once, and only when it is needed. Before the first deploy there is no bucket.
    shelf ??= (async () => ({ files: (await api.r2MadeAt(bucketName)) === null ? new Map() : await api.r2List(bucketName, "sets/"), verifiers: await parseVerifiers(verifyingKeys) }))();
    const { files, verifiers } = await shelf;
    return candidatesOf({ get: (key) => api.r2Get(bucketName, key) }, files, environment, component, verifiers);
  };
  const declared = declarations.filter((d) => components.includes(d.component));
  const found = await Promise.all(declared.map((d) => judgeComponent(d, { environment, config: configOf(d.component), api, wait, rostered: roster.includes(d.component), prepared: prepared.includes(d.component), copies, openers, get: (key) => api.r2Get(bucketName, key) })));
  const problems = found.flatMap((f) => f.problems);
  const lines = found.flatMap((f) => f.lines);
  const restores = found.flatMap((f) => (f.restore === undefined ? [] : [f.restore]));
  if (problems.length > 0) return { lines, problems: problems.with(-1, `${problems.at(-1)} ${RUNBOOK}`), restores: [] };
  return { lines: declared.length === 0 || restores.length > 0 ? lines : [...lines, `no store and no Worker with data was lost (${declared.length} components checked)`], problems, restores };
}
