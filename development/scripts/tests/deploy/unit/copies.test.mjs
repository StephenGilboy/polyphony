// The daily check of the backups (OPS-0005): a night that never ran, a copy
// that can't be used and a second problem behind a first all turn it red,
// and one bad night that clears by itself doesn't. Real keys and signatures,
// a stand-in for the bucket and for Cloudflare's API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cfApi } from "../../../deploy/lib/cf-api.mjs";
import { readYaml } from "../../../lib/workflow-policy.mjs";
import { componentSigningJwk, newIdentity, publicHalves, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { COMPONENTS, STARTED, STARTED_OUTSIDE, checkCopies, checkOutside } from "../../../backup/lib/copies.mjs";
import { run } from "../../../backup/copies.mjs";
import { indexPath, parseSigner, partPath, setIdAt, sha256, signIndex } from "../../../../../edge/packages/backup/src/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const HOUR = 3600;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 31, 10, 23) / 1000;
const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");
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
const check = (s, over = {}) => checkCopies({ environment: "staging", bucket: s.bucket, workerMadeAt: NOW - 30 * DAY, verifyingKeys: KEYS.staging.verifying, now: NOW, started: { staging: Object.keys(FULL) }, ...over });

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

test("given a store that shrank sharply, then it is red for three days, so one skipped run doesn't hide it", async () => {
  const s = shelf();
  await nights(s, [4, 3]);
  const shrunk = { ...FULL, "motif-fugue": { d1: 9, posts: 3 } };
  for (const n of [2, 1, 0, -1]) for (const [c, counts] of Object.entries(shrunk)) await s.copy(c, night(n), counts);
  const at = async (n) => {
    const early = { ...s.bucket, list: async () => new Map([...(await s.bucket.list())].filter(([k]) => k < `sets/${setIdAt(night(n) + 1)}`)) };
    return (await check(s, { bucket: early, now: NOW - n * DAY })).problems;
  };
  for (const n of [2, 1, 0]) assert.deepEqual(await at(n), ["motif-fugue's d1 lost more than half of what it held."], String(n));
  assert.deepEqual(await at(-1), []);
});

test("given an environment whose backups haven't started, then it waits for them, but not for long, and never when copies are there", async () => {
  const empty = shelf();
  const first = { started: {} };
  assert.deepEqual(await check(empty, { ...first, workerMadeAt: null }), { problems: [], note: "its backups haven't started" });
  assert.deepEqual(await check(empty, { ...first, workerMadeAt: NOW - DAY }), { problems: [], note: "its first copies are due" });
  assert.equal((await check(empty, { ...first, workerMadeAt: NOW - 3 * DAY })).problems.length, 4);
  const short = shelf();
  await nights(short, [0], { "motif-tonic": [0] });
  assert.deepEqual((await check(short, { ...first, workerMadeAt: NOW - DAY })).problems, ["no copy of motif-tonic could be restored."]);
});

test("given an environment, or one component of it, whose first nights went well, then each is asked onto the list of those that have started", async () => {
  const s = shelf();
  await nights(s, [2, 1, 0]);
  const after = async (days, staging) => (await check(s, { started: { staging }, workerMadeAt: NOW - days * DAY })).problems;
  const add = (names) => [`the nightly copies of ${names} have started: add to staging's list in development/scripts/backup/started.json.`];
  assert.deepEqual(await after(1, []), []);
  assert.deepEqual(await after(3, []), add("fermata, motif-fugue, motif-repertoire, motif-tonic"));
  assert.deepEqual(await after(3, ["fermata", "motif-fugue", "motif-tonic"]), add("motif-repertoire"));
  // One with no good copy is a problem of its own, and isn't asked onto the list.
  for (const n of [2, 1, 0]) s.files.delete(indexPath(setIdAt(night(n)), "motif-tonic"));
  const { problems } = await check(s, { started: { staging: ["fermata", "motif-fugue"] } });
  assert.match(problems[0], /^no copy of motif-tonic could be restored/);
  assert.deepEqual(problems.slice(1), add("motif-repertoire"));
});

test("security: given an environment that has started, when its copies are all gone, with its backup Worker or without, then it is never taken for a new one", async () => {
  assert.ok(STARTED.staging.length > 0);
  const empty = shelf();
  const gone = COMPONENTS.map((c) => `no copy of ${c.component} could be restored.`);
  assert.deepEqual((await check(empty, { workerMadeAt: null })).problems, ["the backup Worker is gone, so no more copies are made.", ...gone]);
  assert.deepEqual((await check(empty, { workerMadeAt: NOW - HOUR })).problems, gone);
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
const listKey = (id, days = 30) => `${NOW - days * DAY}@${id}:made-up`;
const ENV = { STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS: KEYS.staging.verifying, PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS: KEYS.production.verifying, STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: listKey("aa"), PRODUCTION_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: listKey("bb") };

/** What Backblaze lists of the same shelf: every file sent and locked. */
const LOCKED = { value: { mode: "compliance" } };
const sent = (name, bytes) => [name, { fileName: name, contentLength: bytes.length, contentSha1: sha1(bytes), fileRetention: LOCKED }];
const outsideOf = (s) => new Map([...s.files].map(([k, v]) => sent(k, v)));
/** Backblaze over both shelves, `page` files at a time: the key's own bucket, listed and nothing else. */
const b2 = (shelves, { page = 1000, buckets, change = () => {} } = {}) => async (key) => {
  const env = { "aa:made-up": "staging", "bb:made-up": "production" }[key];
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
const BOTH = { staging: Object.keys(FULL), production: Object.keys(FULL) };
async function both() {
  const shelves = { staging: shelf("staging"), production: shelf("production") };
  for (const s of Object.values(shelves)) await nights(s, [1, 0]);
  return shelves;
}

test("given both environments over Cloudflare's API, a page at a time, then it reads only and answers 0", async () => {
  const said = [];
  const shelves = await both();
  const { cf, seen } = api(shelves, { page: 3 });
  assert.equal(await run({ env: ENV, open: b2(shelves, { page: 3 }), api: cf, now: NOW, say: (l) => said.push(l), started: BOTH, startedOutside: ["staging", "production"] }), 0);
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
    assert.equal(await run({ env, open: b2(shelves), api: api(shelves, opts).cf, now: NOW, say: (l) => said.push(l), started: BOTH, startedOutside: ["staging", "production"] }), 1);
    assert.match(said[0], why);
    assert.ok(!said[0].includes("sentinel-token") && !said[0].includes("a mistake"));
    assert.deepEqual(said.slice(1), ["production: ok, 4 components checked", "production: ok, 4 at Backblaze"]);
  }
});

test("given a clean clone, where nothing is built, then the job's own command still gets as far as asking for its keys", () => {
  // The drift job installs packages and builds nothing, and the gate runs this with everything built. So a file
  // git leaves out of the repository can't be loaded here, whoever asks for it.
  const clean = `import { registerHooks } from "node:module"; import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
    registerHooks({ load(url, c, next) {
      if (url.startsWith("file:") && !url.includes("/node_modules/") && spawnSync("git", ["-C", ${JSON.stringify(REPO)}, "check-ignore", "-q", fileURLToPath(url)]).status !== 1) { process.stderr.write("not built: " + url + "\\n"); throw new Error("not built: " + url); }
      return next(url, c);
    } });`;
  const env = { PATH: process.env.PATH, GITHUB_ACTIONS: "true", CLOUDFLARE_API_TOKEN_READONLY: "a stand-in", CLOUDFLARE_ACCOUNT_ID: "acc", NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clean)}` };
  const ran = spawnSync(join(REPO, "development/scripts/deploy/copies.sh"), { encoding: "utf8", env });
  // Something it reads does try Fugue's WASM and goes on without it, which shows the hook at work.
  assert.match(ran.stderr, /not built: .*fugue_wasm\.js/);
  for (const e of ["staging", "production"]) assert.match(ran.stdout, new RegExp(`::error::${e}: .*_VERIFYING_KEYS is not set`), ran.stderr);
  assert.equal(ran.status, 1);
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
  await change(files);
  return checkOutside({ environment: "staging", outside: files, bucket: s.bucket, setUpAt: NOW - 30 * DAY, verifyingKeys: KEYS.staging.verifying, now: NOW, started: ["staging"], ...over });
};
const last = (files, end) => [...files.keys()].filter((k) => k.endsWith(end)).sort().at(-1);
const drop = (test) => (files) => { for (const k of [...files.keys()]) if (test(k)) files.delete(k); };
const none = (c) => `${c} has no good copy at Backblaze from the last two days.`;
const STRANGER = "Backblaze has files that Cloudflare doesn't: someone else may be adding them, or copies were lost from Cloudflare.";
const OF = "/motif-tonic/";

test("given one component missing at Backblaze, old, without a file, different or not locked, then each is named and the others aren't", async () => {
  const s = shelf();
  await nights(s, [2, 1, 0]);
  assert.deepEqual(await outside(s), { problems: [], note: "4 at Backblaze" });
  const newest = setIdAt(night(0));
  assert.deepEqual((await outside(s, drop((k) => k.includes(OF)))).problems, [none("motif-tonic")]);
  assert.deepEqual((await outside(s, drop((k) => k.includes(OF) && k.includes(newest)))).problems, [], "one night can fail");
  assert.deepEqual((await outside(s, drop((k) => k === `sets/${newest}${OF}index.json`))).problems, [], "or be cut off");
  assert.deepEqual((await outside(s, drop((k) => k.includes(OF) && !k.includes(setIdAt(night(2)))))).problems, [none("motif-tonic")]);
  const part = [...s.files.keys()].find((k) => k.startsWith(`sets/${newest}${OF}`) && !k.endsWith("index.json"));
  const wrong = (what) => [`motif-tonic's copy from 2026-12-31 08:41 UTC ${what}.`];
  assert.deepEqual((await outside(s, (f) => f.delete(part))).problems, wrong("isn't whole at Backblaze"));
  for (const fileRetention of [undefined, { value: null }, { value: { mode: "governance" } }]) {
    assert.deepEqual((await outside(s, (f) => f.set(part, { ...f.get(part), fileRetention }))).problems, wrong("isn't locked at Backblaze"));
  }
});

test("security: given junk under a real copy's names, the size kept, then it doesn't count as the copy", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  const junk = (f) => { for (const [k, v] of s.files) if (k.includes(OF)) f.set(...sent(k, new Uint8Array(v.length))); };
  const { problems } = await outside(s, junk);
  assert.deepEqual(problems, [...[31, 30].map((d) => `motif-tonic's copy from 2026-12-${d} 08:41 UTC isn't the same at Backblaze as in Cloudflare.`), none("motif-tonic")]);
});

test("security: given an index for each component in a set dated ahead, or one Cloudflare doesn't have, then no such set counts and the job is red", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  for (const at of [NOW + 300 * DAY, NOW - 2 * HOUR]) {
    const plant = (f) => { for (const { component } of COMPONENTS) f.set(...sent(indexPath(setIdAt(at), component), new Uint8Array(1))); };
    const alone = (f) => (f.clear(), plant(f));
    assert.deepEqual((await outside(s, alone)).problems, [STRANGER, ...COMPONENTS.map((c) => none(c.component))]);
    assert.deepEqual((await outside(s, plant)).problems, [STRANGER], "beside good copies too");
  }
  // Nor one that Cloudflare does have, dated ahead by its own Worker.
  const ahead = shelf();
  await ahead.copy("motif-tonic", NOW + 300 * DAY, FULL["motif-tonic"]);
  assert.ok((await outside(ahead)).problems.includes(none("motif-tonic")));
});

test("security: given every copy hidden, with or without the setup's own file written again, then the wait for the first copies doesn't start over", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  const all = COMPONENTS.map((c) => none(c.component));
  assert.deepEqual((await outside(s, (f) => f.clear())).problems, all);
  const again = (f) => (f.clear(), f.set("sets/setup-check", { ...sent("sets/setup-check", new Uint8Array(1))[1], uploadTimestamp: NOW * 1000 }));
  assert.deepEqual((await outside(s, again)).problems, [STRANGER, ...all]);
});

test("given a store that was just set up, then its first copies are waited for, a week and no longer, but nobody else's files", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  const at = (days, change = (f) => f.clear()) => outside(s, change, { setUpAt: NOW - days * DAY, started: [] });
  assert.deepEqual(await at(6), { problems: [], note: "its first copies at Backblaze are due" });
  assert.equal((await at(8)).problems.length, 4);
  assert.ok((await at(6, (f) => (f.clear(), f.set(...sent("sets/x", new Uint8Array(1)))))).problems.includes(STRANGER));
});

test("security: given a Backblaze key that is missing, refused or for more than one bucket, or a copy not locked, then that environment is red and both are still checked", async () => {
  const shelves = await both();
  const refused = async (key) => (key.startsWith("aa") ? Promise.reject(new Error("Backblaze b2_authorize_account answered 401 (unauthorized)")) : b2(shelves)(key));
  const unlocked = (env, files) => env === "staging" && delete files.get(last(files, "/index.json")).fileRetention;
  for (const [env, open, why] of [
    [{ ...ENV, STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: "" }, b2(shelves), /^::error::staging: its copies at Backblaze could not be checked: STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY is not set/],
    [{ ...ENV, STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY: "aa:made-up" }, b2(shelves), /^::error::staging: .*STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY doesn't read; run outside-store.sh --rotate/],
    [ENV, refused, /^::error::staging: its copies at Backblaze could not be checked: Backblaze b2_authorize_account answered 401/],
    [ENV, async (key) => b2(shelves, key.startsWith("aa") ? { buckets: ["one", "two"] } : {})(key), /^::error::staging: .*is not a key for one bucket/],
    [ENV, b2(shelves, { change: unlocked }), /^::error::staging: motif-tonic's copy from .* isn't locked at Backblaze\. See/],
  ]) {
    const said = [];
    assert.equal(await run({ env, open, api: api(shelves).cf, now: NOW, say: (l) => said.push(l), started: BOTH, startedOutside: ["staging", "production"] }), 1);
    assert.equal(said.length, 4, said.join("\n"));
    assert.equal(said[0], "staging: ok, 4 components checked");
    assert.match(said[1], why);
    assert.deepEqual(said.slice(2), ["production: ok, 4 components checked", "production: ok, 4 at Backblaze"]);
  }
});

test("given an environment that has started in Cloudflare and not yet at Backblaze, then the job knows the two apart", async () => {
  const shelves = await both();
  const said = [];
  assert.equal(await run({ env: ENV, open: b2(shelves), api: api(shelves).cf, now: NOW, say: (l) => said.push(l), started: BOTH, startedOutside: ["staging"] }), 1);
  assert.deepEqual(said.slice(0, 3), ["staging: ok, 4 components checked", "staging: ok, 4 at Backblaze", "production: ok, 4 components checked"]);
  assert.match(said[3], /^::error::production: its copies at Backblaze have started: add it to /);
});

test("given an environment whose first copies at Backblaze went well, then it is asked onto the list of those that have started", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  assert.deepEqual((await outside(s, undefined, { started: [], setUpAt: NOW - DAY })).problems, []);
  assert.deepEqual((await outside(s, undefined, { started: [], setUpAt: NOW - 3 * DAY })).problems, ["its copies at Backblaze have started: add it to development/scripts/backup/started.json."]);
});

test("security: given an environment that has started at Backblaze, when its copies are gone just after a --rotate, then it is never taken for a new one", async () => {
  const s = shelf();
  await nights(s, [1, 0]);
  assert.deepEqual((await outside(s, (f) => f.clear(), { setUpAt: NOW - HOUR })).problems, COMPONENTS.map((c) => none(c.component)));
});

test("given the lists of what has started, then none is on Backblaze's without being on Cloudflare's", () => {
  assert.deepEqual(STARTED_OUTSIDE.filter((e) => !(STARTED[e]?.length > 0)), []);
});

test("given the list of what has started, then it names environments and components that are real, or a deploy would take a loss for a first install", () => {
  const real = COMPONENTS.map((c) => c.component);
  assert.deepEqual(Object.keys(STARTED).filter((e) => !["staging", "production"].includes(e)), []);
  for (const [e, list] of Object.entries(STARTED)) assert.deepEqual(list.filter((c, i) => !real.includes(c) || list.indexOf(c) !== i), [], e);
});
