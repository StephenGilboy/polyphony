// The daily check of the backups (OPS-0005): a night that never ran, a copy
// that can't be used and a second problem behind a first all turn it red,
// and one bad night that clears by itself doesn't. Real keys and signatures,
// a stand-in for the bucket and for Cloudflare's API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cfApi } from "../../../deploy/lib/cf-api.mjs";
import { readYaml } from "../../../lib/workflow-policy.mjs";
import { componentSigningJwk, newIdentity, publicHalves, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { COMPONENTS, checkCopies, checkOutside } from "../../../backup/lib/copies.mjs";
import { run } from "../../../backup/copies.mjs";
import { indexPath, parseSigner, partPath, setIdAt, sha256, signIndex } from "../../../../../edge/packages/backup/src/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const HOUR = 3600;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 31, 10, 23) / 1000;
const TRIAL = "sets/setup-check";
/** The nightly run, `nights` before the one of NOW's own morning. */
const night = (nights) => Date.UTC(2026, 11, 31, 8, 41) / 1000 - nights * DAY;

const keysFor = (environment) => {
  const root = signingRootOf(environment, newIdentity());
  return { root, verifying: JSON.stringify({ current: publicHalves(environment, root), accepted: [] }) };
};
const KEYS = { staging: keysFor("staging"), production: keysFor("production") };

/** A bucket to put copies in, and what the check reads of it. */
function shelf(environment = "staging") {
  const files = new Map();
  const bucket = { list: async () => new Map([...files].map(([k, v]) => [k, v.length])), get: async (k) => files.get(k) ?? null };
  /** A component's copy, `counts` by store, as its own Worker would sign it. */
  async function copy(component, at, counts, over = {}) {
    const set = setIdAt(at);
    const parts = [];
    for (const [i, [store, count]] of Object.entries(counts).entries()) {
      const bytes = new TextEncoder().encode(`sealed ${store} ${set}`);
      files.set(partPath(set, component, i, store), bytes);
      parts.push({ store, kind: "kv", resource: "r", count, bytes: bytes.length, sha256: await sha256(bytes) });
    }
    const index = { v: 1, environment, component, set, madeAt: at, commit: "c", sealedTo: ["owner-1"], startedEmpty: [], tooLarge: [], parts, ...over };
    files.set(indexPath(set, component), await signIndex(index, await parseSigner(JSON.stringify(componentSigningJwk(environment, KEYS[environment].root, component)))));
    return set;
  }
  return { files, bucket, copy };
}

const FULL = { fermata: { d1: 40, clients: 5, safety: 2 }, "motif-fugue": { d1: 20, posts: 3 }, "motif-repertoire": { d1: 30 }, "motif-tonic": { profile: 3 } };
/** A good copy of everything on each of these nights. */
async function nights(s, list, but = {}) {
  for (const n of list) for (const [c, counts] of Object.entries(FULL)) if (!(but[c] ?? []).includes(n)) await s.copy(c, night(n), counts);
}
const check = (s, over = {}) => checkCopies({ environment: "staging", bucket: s.bucket, workerMadeAt: NOW - 30 * DAY, verifyingKeys: KEYS.staging.verifying, now: NOW, ...over });

test("given a good copy of every component this morning, then nothing is wrong", async () => {
  assert.deepEqual(COMPONENTS.map((c) => c.component), Object.keys(FULL));
  const s = shelf();
  await nights(s, [2, 1, 0]);
  assert.deepEqual(await check(s), { problems: [], note: "4 components checked" });
});

test("given the nightly run stopped, then one missed night says nothing, and from the second every component is named", async () => {
  const s = shelf();
  await nights(s, [3, 2, 1]);
  assert.deepEqual((await check(s)).problems, []);
  const later = (await check(s, { now: NOW + DAY })).problems;
  assert.equal(later.length, 4);
  assert.equal(later[0], "the newest copy of fermata that could be restored is from 2026-12-30 08:41 UTC.");
});

test("given one component failing while another already does, then each is named, every day", async () => {
  const s = shelf();
  await nights(s, [4, 3, 2, 1, 0], { "motif-tonic": [2, 1, 0], "motif-fugue": [1, 0] });
  const { problems } = await check(s);
  assert.deepEqual(problems.map((p) => p.replace(/ that could.*/, "")), ["the newest copy of motif-fugue", "the newest copy of motif-tonic"]);
});

test("given nights cut short, whose parts have no index, then only the second in a row counts, and it says why", async () => {
  const s = shelf();
  await nights(s, [3, 2, 1, 0]);
  const cut = (n) => s.files.delete(indexPath(setIdAt(night(n)), "motif-tonic"));
  cut(0);
  assert.deepEqual((await check(s)).problems, []);
  cut(1);
  assert.deepEqual((await check(s)).problems, ["the newest copy of motif-tonic that could be restored is from 2026-12-29 08:41 UTC. 2026-12-31 08:41: it has no index. 2026-12-30 08:41: it has no index."]);
});

test("given a store that was emptied, shrank sharply or was left out, then the first morning says so", async () => {
  const s = shelf();
  await nights(s, [1]);
  await s.copy("fermata", night(0), { d1: 40, safety: 0 }, { tooLarge: ["clients"] });
  await s.copy("motif-fugue", night(0), { d1: 9, posts: 3 });
  await s.copy("motif-repertoire", night(0), FULL["motif-repertoire"]);
  await s.copy("motif-tonic", night(0), { profile: 0 });
  assert.deepEqual((await check(s)).problems, [
    "fermata's last copy left out clients: it is too large to copy.",
    "motif-fugue's d1 lost more than half of what it held.",
    `motif-tonic's copy from 2026-12-31 08:41 UTC can't be used: profile is empty, but had data in ${setIdAt(night(1))}.`,
  ]);
});

test("security: given a copy that was changed, signed by another component or environment, or lost a part, then it is never counted as good", async () => {
  const today = setIdAt(night(0));
  const part = partPath(today, "motif-tonic", 0, "profile");
  const index = indexPath(today, "motif-tonic");
  const other = shelf("production");
  await other.copy("motif-tonic", night(0), FULL["motif-tonic"]);
  for (const [spoil, says] of [
    [(f) => f.set(part, new TextEncoder().encode(`SEALED profile ${today}`)), /the profile part of motif-tonic's copy .* is not what was signed/],
    [(f) => f.set(part, new Uint8Array(3)), /can't be used: profile was altered/],
    [(f) => f.delete(part), /can't be used: profile is missing/],
    [(f) => f.set(index, f.get(indexPath(today, "motif-repertoire"))), /can't be used: the index is signed by a key that isn't this component's/],
    [(f) => f.set(index, other.files.get(index)), /can't be used: the index is signed by a key that isn't this component's/],
    [(f) => f.set(index, new TextEncoder().encode("{}")), /can't be used: the index is malformed/],
  ]) {
    const s = shelf();
    await nights(s, [1, 0]);
    spoil(s.files);
    const { problems } = await check(s);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0], says);
  }
});

test("given an environment whose backups haven't started, then it waits for them, but not for long, and never when copies are there", async () => {
  const empty = shelf();
  assert.deepEqual(await check(empty, { workerMadeAt: null }), { problems: [], note: "its backups haven't started" });
  assert.deepEqual(await check(empty, { workerMadeAt: NOW - DAY }), { problems: [], note: "its first copies are due" });
  assert.equal((await check(empty, { workerMadeAt: NOW - 3 * DAY })).problems.length, 4);
  const s = shelf();
  await nights(s, [1, 0]);
  assert.deepEqual((await check(s, { workerMadeAt: null })).problems, ["the backup Worker is gone, so no more copies are made."]);
});

const BASE = "https://api.cloudflare.com/client/v4/accounts/acc";
/** Cloudflare's API over both environments' shelves, listing `page` objects at a time. */
function api(shelves, { page = 1000, refuse = () => false } = {}) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, method: init?.method ?? "GET" });
    assert.ok(url.startsWith(BASE), url);
    const u = new URL(url);
    if (refuse(u)) return new Response("{}", { status: 403 });
    if (u.pathname.endsWith("/workers/scripts")) return Response.json({ result: Object.keys(shelves).map((e) => ({ id: `polyphony-backup-${e}`, created_on: "2026-12-01T00:00:00Z" })) });
    const [, environment, key] = /\/r2\/buckets\/polyphony-backup-([a-z]+)\/objects(?:\/(.+))?$/.exec(u.pathname);
    const { files } = shelves[environment];
    if (key !== undefined) {
      const bytes = files.get(decodeURIComponent(key));
      return bytes === undefined ? new Response("{}", { status: 404 }) : new Response(bytes);
    }
    const from = Number(u.searchParams.get("cursor") ?? 0);
    const all = [...files].filter(([k]) => k.startsWith(u.searchParams.get("prefix")));
    const more = from + page < all.length;
    return Response.json({ result: all.slice(from, from + page).map(([k, v]) => ({ key: k, size: v.length })), result_info: more ? { cursor: String(from + page), is_truncated: true } : { is_truncated: false } });
  };
  return { seen, cf: cfApi({ token: "sentinel-token", accountId: "acc", fetchImpl }) };
}
const ENV = { STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS: KEYS.staging.verifying, PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS: KEYS.production.verifying, STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: "staging-list", PRODUCTION_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: "production-list" };

/** What Backblaze lists of the same shelf: every file sent and locked, and the setup's own. */
const LOCKED = { value: { mode: "compliance" } };
const setUpAt = (at) => [TRIAL, { fileName: TRIAL, contentLength: 1, uploadTimestamp: at * 1000, fileRetention: LOCKED }];
const outsideOf = (s, at = NOW - 30 * DAY) => new Map([setUpAt(at), ...[...s.files].map(([k, v]) => [k, { fileName: k, contentLength: v.length, uploadTimestamp: NOW * 1000, fileRetention: LOCKED }])]);
/** Backblaze over both shelves, `page` files at a time: the key's own bucket, listed and nothing else. */
const b2 = (shelves, { page = 1000, buckets, change = () => {} } = {}) => async (key) => {
  const env = /^(staging|production)-list$/.exec(key)[1];
  const all = outsideOf(shelves[env]);
  change(env, all);
  return {
    buckets: buckets ?? [`bucket-${env}`],
    async call(name, body) {
      assert.deepEqual([name, body.bucketId, body.prefix], ["b2_list_file_names", `bucket-${env}`, "sets/"]);
      const names = [...all.keys()].sort();
      const from = body.startFileName === undefined ? 0 : names.indexOf(body.startFileName);
      return { files: names.slice(from, from + page).map((n) => all.get(n)), nextFileName: names[from + page] ?? null };
    },
  };
};
async function both() {
  const shelves = { staging: shelf("staging"), production: shelf("production") };
  for (const s of Object.values(shelves)) await nights(s, [1, 0]);
  return shelves;
}

test("given both environments over Cloudflare's API, a page at a time, then it reads only and answers 0", async () => {
  const said = [];
  const shelves = await both();
  const { cf, seen } = api(shelves, { page: 3 });
  assert.equal(await run({ heldBack: [], env: ENV, open: b2(shelves, { page: 3 }), api: cf, now: NOW, say: (l) => said.push(l) }), 0);
  assert.deepEqual(said, ["staging: ok, 4 components checked", "staging: ok, 4 at Backblaze", "production: ok, 4 components checked", "production: ok, 4 at Backblaze"]);
  assert.deepEqual([...new Set(seen.map((s) => s.method))], ["GET"]);
});

test("given one environment that can't be read, or whose keys are missing, then that is red and the other is still checked", async () => {
  const shelves = await both();
  for (const [opts, env, why] of [
    [{ refuse: (u) => u.pathname.includes("polyphony-backup-staging") }, ENV, /^::error::staging: its copies could not be checked: Cloudflare API GET \/accounts\/<account>\/r2\/buckets\/polyphony-backup-staging\/objects.* answered 403/],
    [{}, { ...ENV, STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS: "" }, /^::error::staging: .*STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS is not set/],
    [{}, { ...ENV, STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS: "a mistake" }, /^::error::staging: .*the backup verifying keys can't be read/],
  ]) {
    const said = [];
    assert.equal(await run({ heldBack: [], env, open: b2(shelves), api: api(shelves, opts).cf, now: NOW, say: (l) => said.push(l) }), 1);
    assert.match(said[0], why);
    assert.ok(!said[0].includes("sentinel-token") && !said[0].includes("a mistake"));
    assert.deepEqual(said.slice(1), ["production: ok, 4 components checked", "production: ok, 4 at Backblaze"]);
  }
});

test("given the drift workflow, then the copies are checked every day, after the nightly run, and the weekly jobs do nothing that day", () => {
  const doc = readYaml(readFileSync(join(REPO, ".github/workflows/drift.yml"), "utf8"), "drift.yml");
  const daily = doc.on.schedule.map((s) => s.cron).find((c) => c.endsWith("* * *"));
  const nightly = /"crons": \["(\d+) (\d+) \* \* \*"\]/.exec(readFileSync(join(REPO, "edge/workers/backup/wrangler.jsonc"), "utf8"));
  const [m, h] = daily.split(" ").map(Number);
  assert.ok(h * 60 + m > Number(nightly[2]) * 60 + Number(nightly[1]) + 30, daily);
  const { copies, ...weekly } = doc.jobs;
  assert.equal(copies.steps.at(-1).run, "development/scripts/deploy/copies.sh");
  assert.ok(existsSync(join(REPO, "development/scripts/deploy/copies.sh")));
  for (const s of copies.steps) assert.equal(s.if, undefined);
  for (const [name, job] of Object.entries(weekly)) for (const s of job.steps) assert.equal(s.if, `github.event.schedule != '${daily}'`, name);
  // It gets the read-only token, public halves and the keys that only list at Backblaze, and nothing else.
  assert.deepEqual(Object.keys(copies.steps.at(-1).env).sort(), ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN_READONLY", "PRODUCTION_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY", "PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS", "STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY", "STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS"]);
});

// The copy outside Cloudflare (OPS-0005 PR 5, D-399).
const outside = async (s, change = () => {}, over = {}) => {
  const files = outsideOf(s);
  change(files);
  return checkOutside({ outside: files, inside: await s.bucket.list(), now: NOW, ...over });
};
const last = (files, end) => [...files.keys()].filter((k) => k.endsWith(end)).sort().at(-1);

test("given one component missing at Backblaze, old, cut short, without a file or not locked, then each is named and the others aren't", async () => {
  const s = shelf();
  await nights(s, [2, 1, 0]);
  assert.deepEqual(await outside(s), { problems: [], note: "4 at Backblaze" });
  const of = "/motif-tonic/";
  const drop = (test) => (files) => { for (const k of [...files.keys()]) if (test(k)) files.delete(k); };
  assert.deepEqual((await outside(s, drop((k) => k.includes(of)))).problems, ["there is no copy of motif-tonic at Backblaze."]);
  const newest = setIdAt(night(0));
  assert.deepEqual((await outside(s, drop((k) => k.includes(of) && k.includes(newest)))).problems, [], "one night can fail");
  assert.deepEqual((await outside(s, drop((k) => k.includes(of) && k.includes(newest)), { now: NOW + DAY })).problems, ["the newest copy of motif-tonic at Backblaze is from 2026-12-30 08:41 UTC."]);
  const part = [...s.files.keys()].find((k) => k.startsWith(`sets/${newest}${of}`) && !k.endsWith("index.json"));
  const whole = ["motif-tonic's copy from 2026-12-31 08:41 UTC isn't whole at Backblaze."];
  assert.deepEqual((await outside(s, (f) => f.delete(part))).problems, whole);
  assert.deepEqual((await outside(s, (f) => f.set(part, { ...f.get(part), contentLength: 1 }))).problems, whole);
  for (const fileRetention of [undefined, { value: null }, { value: { mode: "governance" } }]) {
    assert.deepEqual((await outside(s, (f) => f.set(part, { ...f.get(part), fileRetention }))).problems, ["motif-tonic's copy from 2026-12-31 08:41 UTC isn't locked at Backblaze."]);
  }
});

test("given a copy Backblaze still has after the bucket let it go, then nothing is wrong", async () => {
  const s = shelf();
  await nights(s, [0]);
  const files = outsideOf(s);
  assert.deepEqual(checkOutside({ outside: files, inside: new Map(), now: NOW }).problems, []);
});

test("given a store that was just set up, then its first copies are waited for, a week and no longer", async () => {
  const at = (days) => checkOutside({ outside: new Map([setUpAt(NOW - days * DAY)]), inside: new Map(), now: NOW });
  assert.deepEqual(at(6), { problems: [], note: "its first copies at Backblaze are due" });
  assert.equal(at(8).problems.length, 4);
  assert.equal(checkOutside({ outside: new Map(), inside: new Map(), now: NOW }).problems.length, 4, "nothing there at all");
});

test("security: given a Backblaze key that is missing, refused or for more than one bucket, or a copy not locked, then that environment is red and both are still checked", async () => {
  const shelves = await both();
  const refused = async (key) => (key === "staging-list" ? Promise.reject(new Error("Backblaze b2_authorize_account answered 401 (unauthorized)")) : b2(shelves)(key));
  const unlocked = (env, files) => env === "staging" && delete files.get(last(files, "/index.json")).fileRetention;
  for (const [env, open, why] of [
    [{ ...ENV, STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: "" }, b2(shelves), /^::error::staging: its copies at Backblaze could not be checked: STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY is not set/],
    [ENV, refused, /^::error::staging: its copies at Backblaze could not be checked: Backblaze b2_authorize_account answered 401/],
    [ENV, async (key) => b2(shelves, key === "staging-list" ? { buckets: ["one", "two"] } : {})(key), /^::error::staging: .*is not a key for one bucket/],
    [ENV, b2(shelves, { change: unlocked }), /^::error::staging: motif-tonic's copy from .* isn't locked at Backblaze\. See/],
  ]) {
    const said = [];
    assert.equal(await run({ heldBack: [], env, open, api: api(shelves).cf, now: NOW, say: (l) => said.push(l) }), 1);
    assert.equal(said.length, 4, said.join("\n"));
    assert.equal(said[0], "staging: ok, 4 components checked");
    assert.match(said[1], why);
    assert.deepEqual(said.slice(2), ["production: ok, 4 components checked", "production: ok, 4 at Backblaze"]);
  }
});

test("given production is held back from Backblaze (FU-904), then only staging's copies there are checked, and the job says so", async () => {
  const shelves = await both();
  const said = [];
  const open = async (key) => (assert.equal(key, "staging-list"), b2(shelves)(key));
  assert.equal(await run({ env: ENV, open, api: api(shelves).cf, now: NOW, say: (l) => said.push(l) }), 0);
  assert.deepEqual(said, ["staging: ok, 4 components checked", "staging: ok, 4 at Backblaze", "production: ok, 4 components checked", "production: nothing goes to Backblaze yet (FU-904)"]);
});
