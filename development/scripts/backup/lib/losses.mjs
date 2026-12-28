// Whether a component lost a store, or its Worker, with the data that only
// it had (OPS-0005). The deploy asks before it writes anything, and the
// production plan before the approval: a deploy that went on would start
// again with an empty store and new keys, and say nothing. It only reads,
// but for a copy that it may bring from Backblaze into the bucket (askOutside).
//
// What a copy can bring back needs no stop. For a store that was lost the
// deploy is handed the copy's part to load (load.mjs), and for a Worker that
// is gone the keys its data was written with (restore.mjs). For Fermata's
// database it is handed one more step, to do once that is migrated
// (last-step.mjs). A restore that stopped half-way is handed over again until
// it is finished.
//
// Copies are read only when something looks wrong, so a broken backup never
// holds up a release of an environment that has lost nothing.
import { BackupError, chooseCopy, describeCopies, floorSql, indexPath, judgeStore, judgingCopy, KEEP_SECONDS, ownTables, SECRETS, setIdAt, setTime, parseVerifiers, quoteName, SCHEMA_SQL, floorIn } from "../../../../edge/packages/backup/src/index.ts";
import { DECLARATIONS, NO_INDEX, PASSED_OVER, STARTED, candidatesOf, day } from "./copies.mjs";
import { bringIn } from "./bring-in.mjs";
import { LAST_STEP_PLAN, alsoOpened, hasLastStep, lastStep, whatIsLeft } from "./last-step.mjs";
import { loadStores, readKey } from "./load.mjs";
import { MARKER_KEY, MARKER_SQL, MARKER_TABLE, markers } from "./marker.mjs";
import { OUTSIDE } from "./outside-key.mjs";
import { checkSealed, newMarker, openSecrets, openStores, openable, parseMarker } from "./restore.mjs";

/** How long KV may go on giving an old answer; its list is asked again after it before "empty" is believed. */
export const KV_SETTLES_MS = 65_000;

/** A night's copy is in the bucket within minutes, so one that arrived later than this was brought there. */
const ARRIVES_SECONDS = 60 * 60;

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
    const ask = async () => {
      const keys = await api.kvKeys(id, "");
      return { empty: keys.every((k) => k === MARKER_KEY), listed: keys.includes(MARKER_KEY), marker: await api.kvGet(id, MARKER_KEY) };
    };
    let found = await ask();
    // Nobody counts on what may be empty, and nothing is loaded beside a bound Worker, so then it isn't worth a wait.
    if (s.mayBeEmpty === true && (!found.empty || (await worker(id)).bound)) return { ...found, empty: false, resource: id };
    // A restore may have stopped here: its Worker isn't bound to this store yet, or has no keys yet. An old answer
    // that there is no marker would let a half-restored store be served, or new keys be made over its data.
    const { bound, whole } = await worker(id);
    if (found.empty || (found.marker === null && (found.listed || !(bound && whole)))) {
      await wait(KV_SETTLES_MS);
      const again = await ask();
      // A marker that is still listed and can't be read is one that doesn't read, not none: the run stops on it.
      found = { ...again, marker: again.marker ?? found.marker ?? (again.listed ? "" : null) };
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

/** A copy as every line here names it: its time, and the id that passed-over.json takes, which has the second too. */
const copyAt = (set) => `${day(set)} UTC (${set})`;
const passed = (passedOver) => passedOver.map((p) => `${day(p.set)}: ${p.reason}`).join("; ");
const UNDELETE = "Cloudflare's undelete, which loses nothing and works for 7 days after the deletion";

/** Why a lost store can't be loaded, and what a person can do about it now. */
function wayBack(s, { chosen, passedOver }) {
  const undelete = s.kind === "d1" ? ` First try ${UNDELETE}.` : "";
  if (chosen === null) return `${undelete} No copy of it can be restored: ${passed(passedOver)}.`;
  return `${undelete} The copy from ${copyAt(chosen.set)} has nothing in it either, so nothing says whether it ever held data.`;
}

const countIn = (index, s) => index.parts.find((p) => p.store === s.store)?.count ?? 0;

/**
 * The newest copy that can be used and that this job can open, with the
 * component's keys (when `keys`) and the parts of `stores` opened. A job
 * without the recovery key only names the copy, once those parts are the ones
 * that were signed.
 */
async function openCopy(d, { stores, keys }, candidates, openers, get) {
  let left = candidates;
  for (;;) {
    const { chosen, passedOver } = chooseCopy(describeCopies(d), left);
    const nothing = { chosen, passedOver, secrets: {}, parts: new Map() };
    if (chosen === null) return nothing;
    const held = alsoOpened(d, stores.filter((s) => countIn(chosen, s) > 0), chosen);
    try {
      if (openers.keys === undefined) {
        await checkSealed([...(keys && d.secrets.length > 0 ? [SECRETS] : []), ...held.map((s) => s.store)], chosen, get);
        return nothing;
      }
      return { chosen, passedOver, secrets: keys ? await openSecrets(d, chosen, openers.keys, get) : {}, parts: await openStores(held, chosen, openers.keys, get) };
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      left = left.map((c) => (c.set === chosen.set ? { ...c, refused: e.message } : c));
    }
  }
}

/**
 * Whether each signed index will be at or above its floor once `parts` are
 * loaded: Fugue serves nothing from one that is below it. An index that is
 * in the bucket stays, so only a missing one comes from the copy. With the
 * index beside a database that comes back older, says what that one lacks.
 */
async function checkFloors(d, live, parts, api) {
  const problems = [];
  const lines = [];
  for (const s of d.stores) {
    const found = live.get(s.store);
    // An empty store that isn't being loaded was emptied, which is left alone.
    if (found === undefined || (found.empty && !parts.has(s.store))) continue;
    for (const p of s.pointers ?? []) {
      if (p.floor === undefined) continue;
      const database = parts.get(p.floor.store);
      const floor = database === undefined ? ((await live.get(p.floor.store).floor?.(p.floor.table)) ?? 0) : floorIn(database, p.floor.table);
      const there = found.empty ? null : await readKey[s.kind](api, found.resource, p.key);
      const value = there ?? parts.get(s.store)?.entries.find((e) => e.key === p.key)?.value;
      const { generation, items } = value === undefined ? { generation: 0, items: [] } : p.floor.read(value);
      if (generation < floor) problems.push(`the ${there === null ? "copy's " : ""}${p.key} ${value === undefined ? "is missing" : "is older than the newest one its database has seen"}, so ${d.component} would serve nothing from it. Putting both stores back to one copy needs the one-component command (OPS-0005's PR 8)`);
      if (there === null || database === undefined) continue;
      const history = database.tables.find((t) => t.name === p.floor.history);
      const known = new Set((history?.rows ?? []).map((r) => `${r[history.columns.indexOf("slug")]} ${r[history.columns.indexOf("version")]}`));
      const newer = items.filter((i) => !known.has(`${i.slug} ${i.version}`)).map((i) => i.slug);
      if (newer.length > 0) lines.push(`${d.component}: published after that copy, still served, and without its draft and history: ${newer.join(", ")}`);
    }
  }
  return { problems, lines };
}

/**
 * Why a component's copy isn't the one that was approved, or null.
 * `approved` is what production-plan named, by component, and undefined where
 * nobody approves. The plan can't open a copy, so only the job after it finds
 * out that the one it named can't be used; an older one loses more, so that
 * takes a new approval.
 */
function notApproved(name, set, approved, passedOver = []) {
  if (approved === undefined || approved[name] === set) return null;
  if (approved[name] === undefined) return `the approved plan named no copy for ${name}, and this run would use the one from ${copyAt(set)}. Run the deploy workflow again for a new plan`;
  if (approved[name] === OUTSIDE) return `the approved plan found no copy of ${name} to use, so it only allowed bringing one from Backblaze, and this run would use the one from ${copyAt(set)}. Run the deploy workflow again for a new plan`;
  const why = passedOver.find((p) => p.set === approved[name])?.reason;
  return `the approved plan named the copy of ${name} from ${copyAt(approved[name])}${why === undefined ? "" : `, which can't be used (${why})`}. The one from ${copyAt(set)} isn't used without a new approval`;
}

/**
 * What passed-over.json lists for a component and none of its copies has. A
 * mistyped id would leave the bad copy in use, so it stops the run (`wrong`).
 * One from over 30 days before the newest copy may have been removed since
 * (`gone`), so that is only said. So is any, once the copy in use was brought
 * from Backblaze (`brought`): the bucket no longer holds every copy there was.
 */
function matchesNone(listed, candidates, brought) {
  const sets = candidates.map((c) => c.set);
  const newest = Math.max(...sets.map(setTime));
  const unknown = listed.filter((id) => !sets.includes(id));
  const gone = unknown.filter((id) => (brought && setTime(id) !== null) || newest - (setTime(id) ?? Infinity) > KEEP_SECONDS);
  const wrong = unknown.filter((id) => !gone.includes(id));
  return { gone, wrong: wrong.length === 0 ? null : `passed-over.json lists ${wrong.join(" and ")} for it, which is the id of none of its copies. Take the id from the line that names the copy` };
}

const isSame = (found, named, madeAt) => found?.resource === named.resource && (found.createdAt === undefined || madeAt === undefined || found.createdAt <= madeAt);

/** What the deploy does for one component: the marker to write (null for one that is there), the keys, and the stores to load. */
function restoreOf(d, live, { marker, index, again, parts, secrets, api, config, wait, now }) {
  const first = d.stores[0];
  const at = { kind: first.kind, resource: live.get(first.store).resource };
  const stores = d.stores.filter((s) => parts.has(s.store) && s.neverRestored !== true).map((s) => ({ s, resource: live.get(s.store).resource, part: parts.get(s.store) }));
  const from = `the copy of ${copyAt(marker.set)}`;
  const finish = async (owner) => {
    // Done by an earlier run, which may have stopped before it could say so.
    if (marker.stage === "settled") return whatIsLeft(marker.found);
    try {
      const found = await lastStep({ api, resource: at.resource, bucket: boundTo(config, "r2_buckets", d.stores.find((s) => s.neverRestored), "bucket_name"), index, parts, now: now(), ...owner });
      await markers(api).update(at, { ...marker, stage: "settled", found });
      return whatIsLeft(found);
    } catch (e) {
      throw new Error(`${d.component}: its data is loaded from ${from}, and what changed since that copy couldn't be done again: ${e.message}. Its marker is in place and no Worker was deployed; run the deploy again to go on from there`);
    }
  };
  return { component: d.component, set: marker.set, marker: again ? null : marker, at, secrets, ...(hasLastStep(d.component, marker.stores.map((s) => s.store)) ? { finish } : {}), ...(stores.length === 0 ? {} : { load: () => loadStores({ component: d.component, from, api, wait, at, marker, again, stores }) }) };
}

const NONE = new Set();
/**
 * Goes on with the restore that a component's marker names, from that copy
 * and no other. -> { restore } or { problem }; `loading` holds the stores
 * that aren't whole yet, `pending` those whose pointers may still be missing.
 * `wants` goes with a problem that the same copy from Backblaze would end.
 */
async function resume(d, first, live, { copies, openers, get, api, config, wait, now, prepared, approved, passOver, worker }) {
  const name = d.component;
  let known = { loading: NONE, pending: NONE };
  let wants;
  try {
    const marker = parseMarker(live.get(first.store).marker);
    const from = `the copy of ${copyAt(marker.set)}`;
    const names = new Set(marker.stores.map((s) => s.store));
    // A KV that a Worker is bound to was loaded whole, pointer and all, before that Worker was deployed: no load
    // starts on a store that has one. So `loading` beside it is an old answer.
    const served = live.get(first.store).bound === true;
    const stage = served ? "loaded" : marker.stage;
    known = { loading: stage === "loading" ? names : NONE, pending: names };
    const moved = marker.stores.find((s) => !isSame(live.get(s.store), s, s.createdAt));
    if (moved !== undefined) return { ...known, problem: `${name}: its restore marker names another ${moved.store} store than the one it has now, so it isn't followed.` };
    if (prepared && stage === "loading") return { ...known, problem: `${name}: a restore from ${from} stopped while its data was being loaded, and only a run that deploys its Worker goes on with it.` };
    const other = prepared ? null : notApproved(name, marker.set, approved);
    if (other !== null && approved[name] !== OUTSIDE) return { ...known, problem: `${name}: a restore isn't finished, and ${other}.` };
    // A Worker that keeps its keys may have been lost since the marker was written.
    const keys = d.secrets.length > 0 && (marker.keys !== false || !(await worker()).whole);
    // The last step needs the copy again, until the marker says that it is done.
    const unsettled = stage !== "settled" && hasLastStep(name, [...names]);
    const stores = served ? [] : d.stores.filter((s) => names.has(s.store) && (stage === "loading" || unsettled || s.pointers !== undefined));
    if (!prepared && !passOver.includes(marker.set)) wants = { only: marker.set, stores, keys };
    const named = openable(await copies(name), openers).find((c) => c.set === marker.set) ?? { refused: "it is gone" };
    if ("refused" in named) return { ...known, problem: `${name}: its restore marker names ${from}, which can't be used: ${named.refused}.`, wants };
    const open = alsoOpened(d, stores, named.index);
    const context = { index: named.index, again: true, api, config, wait, now };
    const line = `${name}: goes on with the restore from ${from}${keys ? "; its Worker's keys come from that copy too" : ""}${unsettled ? `. ${LAST_STEP_PLAN}` : ""}`;
    if (openers.keys === undefined) {
      await checkSealed([...(keys ? [SECRETS] : []), ...open.map((s) => s.store)], named.index, get);
      return { ...known, line, restore: restoreOf(d, live, { ...context, marker, parts: new Map(), secrets: {} }) };
    }
    const secrets = keys ? await openSecrets(d, named.index, openers.keys, get) : {};
    const parts = await openStores(open, named.index, openers.keys, get);
    if (other !== null) return { ...known, problem: `${name}: a restore isn't finished, and ${other}.` };
    return { ...known, line, restore: restoreOf(d, live, { ...context, marker: { ...marker, stage }, parts, secrets }) };
  } catch (e) {
    if (!(e instanceof BackupError)) throw e;
    return { ...known, problem: `${name}: its restore can't go on: ${e.message}.`, wants };
  }
}

const UNITS = { d1: "rows", kv: "keys", r2: "objects" };

async function judgeComponent(d, { environment, config, api, wait, now, rostered, prepared, copies, openers, approved, passOver, get }) {
  const name = d.component;
  const script = `polyphony-${name}-${environment}`;
  const worker = async (id) => {
    const bindings = (await api.workerBindings(script)) ?? [];
    return { bound: bindings.some((b) => b.resource === id), whole: d.secrets.every((n) => bindings.some((b) => b.name === n)) };
  };
  const looked = d.stores.filter((s) => s.neverRestored !== true);
  const live = new Map(await Promise.all(looked.map(async (s) => [s.store, await look[s.kind](s, config, { api, wait, worker })])));
  // A store that may be empty (Fermata's client registrations) never stops a deploy, but is loaded when it was lost.
  const stores = looked.filter((s) => s.mayBeEmpty !== true);
  const spare = looked.filter((s) => s.mayBeEmpty === true);
  const lines = [];
  const problems = [];
  // Each component keeps its marker in its first store, whatever is being restored.
  const first = stores[0];
  const marked = typeof live.get(first.store).marker === "string";
  const found = marked ? await resume(d, first, live, { copies, openers, get, api, config, wait, now, prepared, approved, passOver, worker }) : { loading: NONE, pending: NONE };
  // What only a copy from somewhere else would end: Backblaze is asked for it, where the run may (askOutside).
  let wants;
  if (found.wants !== undefined) wants = { ...found.wants, problems: [found.problem] };
  else if (found.problem !== undefined) problems.push(found.problem);
  if (found.line !== undefined) lines.push(prepared ? `${name}: a restore waits for its Worker, which this run doesn't deploy` : found.line);
  for (const s of stores) {
    const keys = found.pending.has(s.store) ? [] : await lostKeys(s, live);
    if (keys.length > 0) problems.push(`${name}'s ${s.store} store has lost ${keys.join(" and ")}, though something else is in it. No deploy may write over it, so every deploy to ${environment} waits until it is put right.`);
  }
  const empty = stores.filter((s) => live.get(s.store).empty && !found.loading.has(s.store));
  const spareEmpty = marked || prepared ? [] : spare.filter((s) => live.get(s.store).empty);
  // A held Worker isn't deployed, so its restore waits, marker and all, for the run that does.
  const result = (restore) => ({ lines, problems, restore, wants });
  // Without its Worker, a component's generated secrets are gone too. One that seals none has lost nothing by it,
  // a held one has no Worker to lose, and a restore that is under way brings them back.
  const workerGone = !prepared && !marked && d.secrets.length > 0 && (await api.workerMadeAt(script)) === null;
  if (empty.length === 0 && spareEmpty.length === 0 && !workerGone) return result(prepared ? undefined : found.restore);

  const candidates = openable(await copies(name), openers);
  const described = describeCopies(d);
  const judging = judgingCopy(described, candidates);
  if (judging === null) {
    const what = [...empty.map((s) => `its ${s.store} store is empty`), ...(workerGone ? ["its Worker is gone"] : [])].join(" and ");
    if (what === "") return result(found.restore);
    // An index that is there and can't be used is a copy someone made: not a first install.
    const refused = chooseCopy(described, candidates).passedOver.filter((p) => p.reason !== NO_INDEX);
    if (rostered || refused.length > 0) {
      const problem = `${name}: ${what}, and there is no copy to compare it with${refused.length > 0 ? ` (${passed(refused)})` : ""}, so whether it lost data can't be told.`;
      if (prepared || marked) problems.push(problem);
      else wants = { stores: empty, keys: workerGone, problems: [problem] };
    }
    else lines.push(`${name}: ${what}, and it has never had a copy: a first install, nothing to restore`);
    return result(prepared ? undefined : found.restore);
  }
  const lost = [];
  for (const s of empty) {
    const store = live.get(s.store);
    const state = judgeStore(store, judging, s.store);
    const startedEmpty = candidates.some((c) => c.index?.startedEmpty.includes(s.store)) && countIn(judging, s) === 0;
    if (state === "lost" && !startedEmpty) lost.push(s);
    else lines.push(`${name}: its ${s.store} store is empty and ${state === "emptied" ? "is the one its copies name, so it wasn't lost" : state === "lost" ? "was started empty" : "is newer than its copies"}; left alone`);
  }
  const how = (s) => (live.get(s.store).missing ? "it is gone" : "a new, empty one is in its place");
  const needsKeys = workerGone && (await Promise.all(stores.map((s) => live.get(s.store).hasData()))).includes(true);
  const lostSpare = spareEmpty.filter((s) => judgeStore(live.get(s.store), judging, s.store) === "lost");
  if (marked || prepared) {
    for (const s of lost) problems.push(`${name}'s ${s.store} store is lost: ${how(s)}, ${marked ? "and an earlier restore isn't finished" : "and only a run that deploys its Worker loads it"}.`);
    return result(prepared ? undefined : found.restore);
  }
  if (lost.length === 0 && lostSpare.length === 0 && !needsKeys) return result();

  // What the Worker's keys wrote was lost, or the Worker was: Fermata's client registrations need none of them.
  const givesKeys = d.secrets.length > 0 && (workerGone || lost.length > 0);
  const copy = await openCopy(d, { stores: lost, keys: givesKeys }, candidates, openers, get);
  const { chosen, passedOver, secrets, parts } = copy;
  const copyless = [];
  for (const s of lost) {
    if (chosen === null || countIn(chosen, s) === 0) copyless.push(`${name}'s ${s.store} store is lost: ${how(s)}.${wayBack(s, copy)}`);
  }
  const goneWithKeys = `${name}'s Worker is gone while its data is there, and a new one would get new keys, which its data can't be used with.`;
  if (needsKeys && chosen === null) copyless.push(`${goneWithKeys} No copy that can be restored has the old ones${passedOver.length > 0 ? `: ${passed(passedOver)}` : ""}.`);
  if (copyless.length > 0) wants = { stores: lost, keys: givesKeys, problems: copyless };
  if (chosen === null || wants !== undefined) return result();
  const { arrivedAt } = candidates.find((c) => c.set === chosen.set);
  const brought = arrivedAt !== undefined && arrivedAt - setTime(chosen.set) > ARRIVES_SECONDS;
  const { gone, wrong } = matchesNone(passOver, candidates, brought);
  if (gone.length > 0) lines.push(`${name}: passed-over.json lists ${gone.join(" and ")}, which is the id of none of its copies ${brought ? "in Cloudflare's bucket" : "and is over 30 days older than the newest"}; not used`);
  const other = wrong ?? notApproved(name, chosen.set, approved, passedOver);
  if (other !== null) {
    if (lost.length === 0 && !needsKeys) lines.push(`${name}: its ${lostSpare.map((s) => s.store).join(" and ")} store stays empty: ${other}.`);
    else problems.push(`${name}: ${[...lost.map((s) => `its ${s.store} store is lost`), ...(needsKeys ? ["its Worker is gone while its data is there"] : [])].join(" and ")}, and ${other}.`);
    return result();
  }
  const load = [...lost];
  for (const s of lostSpare) {
    try {
      if (countIn(chosen, s) === 0) throw new BackupError("it has none");
      if (openers.keys === undefined) await checkSealed([s.store], chosen, get);
      else for (const [k, part] of await openStores([s], chosen, openers.keys, get)) parts.set(k, part);
      load.push(s);
    } catch (e) {
      if (!(e instanceof BackupError)) throw e;
      lines.push(`${name}: its ${s.store} store is new and empty, and the copy from ${copyAt(chosen.set)} can't fill it: ${e.message}`);
    }
  }
  if (load.length === 0 && !needsKeys) return result();
  // The copy's keys are the right ones only for the stores it was made of, or that are loaded from it.
  const moved = !givesKeys ? undefined : stores.find((s) => {
    const named = chosen.parts.find((p) => p.store === s.store);
    return !lost.includes(s) && named !== undefined && !live.get(s.store).empty && !isSame(live.get(s.store), named, chosen.madeAt);
  });
  if (moved !== undefined) {
    const why = `The copy from ${copyAt(chosen.set)} is of another ${moved.store} store than the one it has now, so its keys may not be the right ones.`;
    if (needsKeys) problems.push(`${goneWithKeys} ${why}`);
    else problems.push(`${name}'s ${lost.map((s) => s.store).join(" and ")} store is lost. ${why}`);
    return result();
  }
  if (openers.keys !== undefined && lost.length > 0 && problems.length === 0) {
    const floors = await checkFloors(d, live, parts, api).catch((e) => {
      if (!(e instanceof BackupError)) throw e;
      return { problems: [e.message], lines: [] };
    });
    problems.push(...floors.problems.map((p) => `${name}'s ${lost.map((s) => s.store).join(" and ")} store is lost, and can't be loaded from the copy of ${copyAt(chosen.set)}: ${p}.`));
    lines.push(...floors.lines);
  }
  if (problems.length > 0) {
    if (needsKeys) problems.push(`${goneWithKeys} The copy from ${copyAt(chosen.set)} has the old ones, once the rest is put right.`);
    return result();
  }
  const newer = passedOver.length > 0 ? ` (newer ones passed over: ${passed(passedOver)})` : "";
  for (const s of load) {
    const undelete = s.kind === "d1" ? ` What was written since is lost; ${UNDELETE}, would keep it.` : "";
    lines.push(`${name}: its ${s.store} store is lost: ${how(s)}; ${countIn(chosen, s)} ${UNITS[s.kind]} come back from the copy of ${copyAt(chosen.set)}${newer}.${undelete}`);
  }
  if (hasLastStep(name, load.map((s) => s.store))) lines.push(LAST_STEP_PLAN);
  if (brought) lines.push(`${name}: that copy was put in the bucket on ${day(setIdAt(arrivedAt))} UTC, well after its own night: it came from Backblaze, unless someone else put it there. Whether Backblaze has a newer one that can't be used stands in the log of the run that brought it`);
  if (workerGone) lines.push(`${name}: its Worker is gone ${needsKeys ? "while its data is there" : "too"}; the new one gets its old keys back, from the copy of ${copyAt(chosen.set)}`);
  else if (givesKeys) lines.push(`${name}: its Worker's own keys go back to the ones in that copy, so one that was replaced since is undone: ${d.secrets.join(", ")}`);
  try {
    const marker = newMarker(chosen.set, load.map((s) => ({ store: s.store, kind: s.kind, resource: live.get(s.store).resource, createdAt: live.get(s.store).createdAt, workerBound: live.get(s.store).bound === true })), { keys: givesKeys || d.secrets.length === 0 });
    return result(restoreOf(d, live, { marker, index: chosen, again: false, parts, secrets, api, config, wait, now }));
  } catch (e) {
    if (!(e instanceof BackupError)) throw e;
    problems.push(`${name}'s store can't be loaded: ${e.message}.`);
    return result();
  }
}

/**
 * What the components of one environment have lost. configOf(component) is
 * the Worker's own level of its config, with real ids; `roster` is the
 * components that have had a good copy (started.json), for which no copy at
 * all is never a first install; `prepared` those of `components` that this
 * run migrates and doesn't deploy; `openers` the recovery keys that count
 * (restore.mjs, openersOf); `approved` the copies that may be used, by
 * component, where someone approved them (production), and `passOver` those
 * that may not. -> { lines, problems, restores, named }: the first two
 * hold components, stores and times only, since they go to a public log. A
 * restore is { component, set, marker, at, secrets, load, finish }: the copy it comes from, the marker to write, or
 * null for one that is there already, where it lives, the opened keys, which
 * go nowhere but into the new Worker, and what loads its stores once every
 * marker is written, when it has any to load. finish({ owner, totpSecret }) is only there for Fermata's
 * database: it does the last step unless that is done, and answers what the Owner has to do. The copy's parts are already
 * open and checked by then, so nothing is written for one that can't be used.
 *
 * `outside` is the second place the copies are kept (Backblaze), for a
 * component whose bucket has none it can use: undefined for a run that never
 * looks there; {} for production-plan, which may not read it and only says that
 * the run would look; { open, beforeApply } for a job, where open() gives
 * bring-in.mjs's reader and beforeApply says that the bucket may still be made.
 * On staging the copy found there goes into the bucket and is judged again. In
 * production it goes there once the plan said so, and the run then stops: it
 * is for the next plan to name that copy. `named` is what a plan passes on, by
 * component: a copy's id, or OUTSIDE.
 */
export async function findLosses({ environment, components, configOf, api, verifyingKeys, openers, prepared = [], approved, outside, passOver = PASSED_OVER[environment] ?? {}, roster = STARTED[environment] ?? [], declarations = DECLARATIONS, wait = (ms) => new Promise((done) => setTimeout(done, ms)), now = () => Math.floor(Date.now() / 1000) }) {
  const bucketName = `polyphony-backup-${environment}`;
  const get = (key) => api.r2Get(bucketName, key);
  // Read once, and only when it is needed. Before the first deploy there is no bucket.
  const readShelf = async () => {
    const objects = (await api.r2MadeAt(bucketName)) === null ? new Map() : await api.r2Objects(bucketName, "sets/");
    return { objects, files: new Map([...objects].map(([key, o]) => [key, o.size])), verifiers: await parseVerifiers(verifyingKeys) };
  };
  let shelf;
  const copies = async (component) => {
    const { objects, files, verifiers } = await (shelf ??= readShelf());
    const found = await candidatesOf({ get }, files, environment, component, verifiers);
    return found.map((c) => ({ ...c, arrivedAt: objects.get(indexPath(c.set, component))?.at, ...(passOver[component]?.includes(c.set) && !("refused" in c) ? { refused: "passed-over.json lists it" } : {}) }));
  };
  const judge = (d) => judgeComponent(d, { environment, config: configOf(d.component), api, wait, now, rostered: roster.includes(d.component), prepared: prepared.includes(d.component), copies, openers, approved, passOver: passOver[d.component] ?? [], get });
  let opened;
  const askOutside = async (d, found) => {
    const name = d.component;
    const { wants, ...rest } = found;
    if (wants === undefined) return rest;
    const still = (why) => ({ ...rest, problems: [...rest.problems, ...wants.problems, ...(why === undefined ? [] : [`${name}: ${why}.`])] });
    if (outside === undefined) return still();
    if (outside.open === undefined) return { ...rest, named: OUTSIDE, lines: [...rest.lines, ...wants.problems, `${name}: no copy in Cloudflare can be used, so once approved the production job looks for one at Backblaze, the second place they are kept. It puts ${wants.only === undefined ? "the newest usable one" : `the one from ${copyAt(wants.only)}, which the restore began with,`} into Cloudflare's bucket and stops. It loads nothing, for any component: the next plan names that copy, with its time, for your approval`, ...((await api.r2MadeAt(bucketName)) === null ? [`${name}: that bucket is gone too, so the job first applies the infrastructure plan, which makes the bucket again, and a new, empty store in place of each one that is gone. That is in the way of ${UNDELETE}: undelete a database deleted less than 7 days ago before you approve`] : [])] };
    if (approved !== undefined && approved[name] !== OUTSIDE) return still("Backblaze wasn't asked for a copy, since the approved plan didn't say so");
    if ((await api.r2MadeAt(bucketName)) === null) return outside.beforeApply ? { ...rest, waits: true, lines: [...rest.lines, `${name}: it lost data, and the bucket for its copies is gone too. This run applies the infrastructure plan first, which makes the bucket again; then it brings a copy there from Backblaze, and stops`] } : still("there is no bucket to bring a copy from Backblaze into");
    let brought;
    try {
      const { files, verifiers } = await (shelf ??= readShelf());
      const reader = await (opened ??= outside.open());
      brought = await bringIn(d, { ...wants, environment, outside: reader, bucket: { files, get, put: (key, bytes) => api.r2Put(bucketName, key, bytes) }, verifiers, openers, passOver: passOver[name] });
    } catch (e) {
      return still(`no copy could be brought from Backblaze: ${e.message}`);
    }
    if (brought.none !== undefined) return still(`Backblaze has no copy that can be used either: ${brought.none}`);
    if (brought.added === 0) return still(`the newest usable copy at Backblaze, from ${copyAt(brought.set)}, is in Cloudflare's bucket already, so bringing it changes nothing`);
    const line = `${name}: the copy from ${copyAt(brought.set)} was brought from Backblaze into Cloudflare's bucket${brought.passedOver.length > 0 ? ` (newer ones there passed over: ${passed(brought.passedOver)})` : ""}`;
    if (approved !== undefined) return { ...rest, problems: [...rest.problems, `${line}, as approved, and nothing was loaded. Run the deploy workflow again: its plan names that copy, and approving it loads it.`] };
    shelf = undefined;
    const { wants: more, ...again } = await judge(d);
    return { ...again, lines: [line, ...again.lines], problems: [...again.problems, ...(more?.problems ?? [])] };
  };
  const declared = declarations.filter((d) => components.includes(d.component));
  const judged = await Promise.all(declared.map(judge));
  const found = [];
  // One at a time: each may change what the bucket holds.
  for (const [i, d] of declared.entries()) found.push(await askOutside(d, judged[i]));
  const problems = found.flatMap((f) => f.problems);
  const lines = found.flatMap((f) => f.lines);
  const restores = found.flatMap((f) => (f.restore === undefined ? [] : [f.restore]));
  if (problems.length > 0) return { lines, problems: problems.with(-1, `${problems.at(-1)} ${RUNBOOK}`), restores: [], named: [] };
  const named = [...restores.map(({ component, set }) => ({ component, set })), ...found.flatMap((f, i) => (f.named === undefined ? [] : [{ component: declared[i].component, set: f.named }]))];
  return { lines: declared.length === 0 || named.length > 0 || found.some((f) => f.waits) ? lines : [...lines, `no store and no Worker with data was lost (${declared.length} components checked)`], problems, restores, named };
}
