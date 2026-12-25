// The setup of the copy at Backblaze (OPS-0005 PR 5, D-399), run whole
// against a stand-in for Backblaze's API and for GitHub: what it makes, what
// it keeps, and that no key is stored before it was tried, or ever printed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { backblaze, listSets } from "../../../backup/lib/backblaze.mjs";
import { ADD_KEY, LIST_KEY, READ_KEY, TRIAL, isOutsideKey, readDatedKey } from "../../../backup/lib/outside-key.mjs";
import { LIFECYCLE, LOCK_DAYS, bucketName, keysOf, setUp } from "../../../backup/lib/outside-store.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const ACCOUNT = "0a0a0a0a0a0a";
const MASTER = { id: ACCOUNT, secret: "sentinel-master" };
const ALL = ["listKeys", "writeKeys", "deleteKeys", "listBuckets", "writeBuckets", "readBucketRetentions", "writeBucketRetentions", "listFiles", "readFiles", "writeFiles", "deleteFiles", "readFileRetentions"];
/** What each call needs of a key, as Backblaze's pages say. */
const NEEDS = { b2_list_keys: "listKeys", b2_create_key: "writeKeys", b2_delete_key: "deleteKeys", b2_list_buckets: "listBuckets", b2_create_bucket: "writeBuckets", b2_update_bucket: "writeBuckets", b2_get_upload_url: "writeFiles", b2_hide_file: "writeFiles", b2_list_file_names: "listFiles", b2_list_file_versions: "listFiles", b2_delete_file_version: "deleteFiles" };

/** Backblaze, as far as the setup uses it. `twist(name, body, answer)` may change an answer, or throw one. */
function fakeB2({ twist = (_n, _b, a) => a, busy = null } = {}) {
  const keys = new Map([[MASTER.id, { secret: MASTER.secret, capabilities: ALL, bucketIds: null, namePrefix: null }]]);
  const buckets = [];
  const files = []; // newest first
  const calls = [];
  const retention = (k, f) => (k.capabilities.includes("readFileRetentions") ? { isClientAuthorizedToRead: true, value: f.lock } : { isClientAuthorizedToRead: false, value: null });
  const seen = (k, b) => files.filter((f) => f.bucketId === b.bucketId && f.fileName.startsWith(b.prefix)).map((f) => ({ ...f, fileRetention: retention(k, f) }));
  const act = {
    // Two at a time, so a run that reads only the first page leaves old keys alive.
    b2_list_keys(b) {
      const all = [...keys].filter(([id]) => id !== MASTER.id).map(([applicationKeyId, k]) => ({ applicationKeyId, keyName: k.name }));
      const from = b.startApplicationKeyId === undefined ? 0 : all.findIndex((k) => k.applicationKeyId === b.startApplicationKeyId);
      return { keys: all.slice(from, from + 2), nextApplicationKeyId: all[from + 2]?.applicationKeyId ?? null };
    },
    b2_create_key(b) {
      const applicationKeyId = `${ACCOUNT}${String(keys.size).padStart(13, "0")}${calls.length}`;
      const applicationKey = `sentinel-key-${applicationKeyId}`;
      keys.set(applicationKeyId, { name: b.keyName, secret: applicationKey, capabilities: b.capabilities, bucketIds: b.bucketIds, namePrefix: b.namePrefix ?? null });
      return { applicationKeyId, applicationKey };
    },
    b2_delete_key: (b) => (keys.delete(b.applicationKeyId), {}),
    b2_list_buckets: (b) => ({ buckets: buckets.filter((x) => x.bucketName === b.bucketName).map((x) => structuredClone(x)) }),
    b2_create_bucket(b) {
      const bucket = { bucketId: `bucket-${buckets.length + 1}`, bucketName: b.bucketName, bucketType: b.bucketType, lifecycleRules: [], fileLockConfiguration: { isClientAuthorizedToRead: true, value: { isFileLockEnabled: b.fileLockEnabled === true, defaultRetention: { mode: null, period: null } } } };
      buckets.push(bucket);
      return structuredClone(bucket);
    },
    b2_update_bucket(b) {
      const bucket = buckets.find((x) => x.bucketId === b.bucketId);
      bucket.bucketType = b.bucketType;
      bucket.lifecycleRules = b.lifecycleRules.map((r) => ({ daysFromStartingToCancelingUnfinishedLargeFiles: null, ...r }));
      bucket.fileLockConfiguration.value = { isFileLockEnabled: true, defaultRetention: b.defaultRetention };
      return bucket;
    },
    b2_get_upload_url: (b) => ({ uploadUrl: `https://pod.test/${b.bucketId}`, authorizationToken: "upload-token" }),
    b2_hide_file: (b) => (files.unshift({ fileName: b.fileName, bucketId: b.bucketId, fileId: `f${files.length}`, action: "hide", lock: null }), {}),
    b2_list_file_versions: (b, k) => ({ files: seen(k, b).slice(0, b.maxFileCount) }),
    b2_list_file_names(b, k) {
      const newest = new Map(seen(k, b).toReversed().map((f) => [f.fileName, f]));
      return { files: [...newest.values()].filter((f) => f.action === "upload").slice(0, b.maxFileCount), nextFileName: null };
    },
    b2_delete_file_version: () => ({}),
  };
  const no = (status, code) => Response.json({ status, code, message: "sentinel-message" }, { status });
  const fetchImpl = async (url, init) => {
    const auth = init.headers.Authorization;
    if (url === "https://api.backblazeb2.com/b2api/v4/b2_authorize_account") {
      const [id, secret] = Buffer.from(auth.replace("Basic ", ""), "base64").toString().split(":");
      const k = keys.get(id);
      if (k?.secret !== secret) return no(401, "unauthorized");
      return Response.json({ accountId: ACCOUNT, authorizationToken: id, apiInfo: { storageApi: { apiUrl: "https://api.test", allowed: { buckets: k.bucketIds?.map((b) => ({ id: b, name: null })) ?? null, capabilities: k.capabilities, namePrefix: k.namePrefix } } } });
    }
    if (url.startsWith("https://pod.test/")) {
      assert.equal(auth, "upload-token");
      const bucketId = url.split("/").at(-1);
      assert.equal(init.headers["X-Bz-Content-Sha1"], createHash("sha1").update(init.body).digest("hex"));
      const held = buckets.find((b) => b.bucketId === bucketId).fileLockConfiguration.value.defaultRetention;
      const f = { fileName: decodeURIComponent(init.headers["X-Bz-File-Name"]), bucketId, fileId: `f${files.length}`, action: "upload", contentLength: init.body.length, uploadTimestamp: 1, lock: { mode: held.mode } };
      files.unshift(f);
      return Response.json(f);
    }
    const name = url.replace("https://api.test/b2api/v4/", "");
    const body = JSON.parse(init.body);
    const k = keys.get(auth);
    calls.push([name, auth === MASTER.id ? "master" : k.name, body]);
    if (name === busy) return no(503, "service_unavailable");
    const place = body.prefix ?? body.fileName;
    if (!k.capabilities.includes(NEEDS[name]) || (k.bucketIds !== null && !k.bucketIds.includes(body.bucketId)) || (k.namePrefix !== null && place !== undefined && !place.startsWith(k.namePrefix))) return no(401, "unauthorized");
    try {
      return Response.json(twist(name, body, act[name](body, k)));
    } catch (e) {
      return e.code === undefined ? Promise.reject(e) : no(e.status, e.code);
    }
  };
  return { keys, buckets, files, calls, fetchImpl, made: () => [...keys].filter(([id]) => id !== MASTER.id).map(([, k]) => k.name).sort() };
}

function fakeGh({ missing = [], failOn = () => false } = {}) {
  const stored = { staging: {}, production: {}, drift: {} };
  return {
    stored,
    environmentExists: async (env) => !missing.includes(env),
    secretNames: async (env) => Object.keys(stored[env]),
    async setSecret(env, name, value) {
      if (failOn(env, name)) throw new Error(`gh secret set ${name} --env ${env} failed`);
      stored[env][name] = value;
    },
    async deleteSecret(env, name) {
      if (failOn(env, name, "delete")) throw new Error(`gh secret delete ${name} --env ${env} failed`);
      delete stored[env][name];
    },
  };
}

/** One run, with what it printed and asked. */
async function go(b2, gh, { rotate, answers = [MASTER.id, MASTER.secret] } = {}) {
  const said = [];
  const left = [...answers];
  let error = null;
  try {
    await setUp({ gh, rotate, now: () => 1_800_000_000, open: (key) => backblaze(key, b2.fetchImpl), log: (l) => said.push(l), ask: async (p) => (said.push(p), left.shift()) });
  } catch (e) {
    error = e.message;
  }
  assert.ok(!/sentinel/.test([...said, error].join("\n")), "no key and nothing Backblaze quotes back is printed");
  return { said, error, asked: answers.length - left.length };
}
const listOf = (gh, env) => readDatedKey(gh.stored.drift[`${env.toUpperCase()}_${LIST_KEY}`]);
/** Every key GitHub holds, as Backblaze would be given it. */
const keysIn = (stored) => Object.values(stored).flatMap((s) => Object.values(s)).map((v) => readDatedKey(v)?.key ?? v);
const names = (env) => [`polyphony-backup-${env}-add`, `polyphony-backup-${env}-list`, `polyphony-backup-${env}-read`];

test("given nothing at Backblaze, then one run makes a private locked bucket and three tried keys for each environment, and stores them in GitHub", async () => {
  const [b2, gh] = [fakeB2(), fakeGh()];
  const r = await go(b2, gh);
  assert.equal(r.error, null);
  assert.equal(r.said.at(-1), "done");
  for (const [i, env] of ["staging", "production"].entries()) {
    const b = b2.buckets[i];
    assert.deepEqual([b.bucketName, b.bucketType], [bucketName(env, ACCOUNT), "allPrivate"]);
    assert.deepEqual(b.fileLockConfiguration.value, { isFileLockEnabled: true, defaultRetention: { mode: "compliance", period: { duration: LOCK_DAYS[env], unit: "days" } } });
    assert.deepEqual(b.lifecycleRules.map(({ fileNamePrefix, daysFromUploadingToHiding, daysFromHidingToDeleting }) => ({ fileNamePrefix, daysFromUploadingToHiding, daysFromHidingToDeleting })), LIFECYCLE);
    assert.deepEqual(Object.keys(gh.stored[env]).sort(), [ADD_KEY, READ_KEY].sort());
    assert.equal(listOf(gh, env).madeAt, 1_800_000_000);
    // Its trial file is out of sight, so the daily check doesn't take it for a stranger's.
    assert.ok(b2.files.some((f) => f.bucketId === b.bucketId && f.fileName === TRIAL));
    assert.equal((await listSets(await backblaze(listOf(gh, env).key, b2.fetchImpl), b.bucketId)).size, 0);
  }
  assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
  assert.deepEqual(Object.keys(gh.stored.drift).sort(), [`PRODUCTION_${LIST_KEY}`, `STAGING_${LIST_KEY}`]);
  assert.ok(!b2.buckets.some((b) => b.bucketName.includes(ACCOUNT)), "bucket names are public, and don't hold the account's id");
});

test("security: given the keys it stored, then each is for one environment's bucket, the Worker's only adds, the daily check's never opens a file, and none is the master key", async () => {
  const [b2, gh] = [fakeB2(), fakeGh()];
  await go(b2, gh);
  for (const [i, env] of ["staging", "production"].entries()) {
    const open = async (home, name) => backblaze(gh.stored[home][name], b2.fetchImpl);
    const [add, read, list] = [await open(env, ADD_KEY), await open(env, READ_KEY), await backblaze(listOf(gh, env).key, b2.fetchImpl)];
    assert.deepEqual([add, read, list].map((k) => k.buckets), Array(3).fill([`bucket-${i + 1}`]));
    assert.deepEqual([add.capabilities, add.prefix], [["writeFiles"], "sets/"]);
    assert.deepEqual([read.capabilities, read.prefix], [["listFiles", "readFiles"], null]);
    assert.deepEqual([list.capabilities, list.prefix], [["listFiles", "readFileRetentions"], "sets/"]);
  }
  const values = keysIn(gh.stored);
  assert.equal(new Set(values).size, 6);
  for (const v of values) assert.ok(isOutsideKey(v) && !v.includes(MASTER.secret));
});

test("given everything is in place, then a second run changes nothing and asks for no key", async () => {
  const [b2, gh] = [fakeB2(), fakeGh()];
  await go(b2, gh);
  const before = [structuredClone(gh.stored), b2.calls.length];
  const r = await go(b2, gh);
  assert.deepEqual([r.error, r.asked, r.said], [null, 0, ["nothing to do: every key is already in GitHub, by name. To replace them, after a leak say, use --rotate"]]);
  assert.deepEqual([gh.stored, b2.calls.length], before);
});

test("given one secret is gone, or --rotate, then new keys replace the old ones in the same bucket, and only where needed", async () => {
  const [b2, gh] = [fakeB2(), fakeGh()];
  await go(b2, gh);
  const first = structuredClone(gh.stored);
  delete gh.stored.drift[`STAGING_${LIST_KEY}`];
  const r = await go(b2, gh);
  assert.equal(r.error, null);
  assert.ok(r.said.includes("staging: bucket kept"));
  assert.match(r.said.join("\n"), /staging: three keys .*; 3 older one\(s\) deleted, so the nightly copy to Backblaze fails until the next staging deploy/);
  assert.notEqual(gh.stored.staging[ADD_KEY], first.staging[ADD_KEY]);
  assert.deepEqual(gh.stored.production, first.production);
  await assert.rejects(backblaze(first.staging[ADD_KEY], b2.fetchImpl), /b2_authorize_account answered 401/);

  assert.equal((await go(b2, gh, { rotate: true })).error, null);
  assert.equal(b2.buckets.length, 2);
  assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
  for (const env of ["staging", "production"]) for (const k of [ADD_KEY, READ_KEY]) assert.notEqual(gh.stored[env][k], first[env][k]);
  for (const v of keysIn(first)) await assert.rejects(backblaze(v, b2.fetchImpl));
});

test("security: given a --rotate that stops once the marks are gone, then it says older keys may work and how to finish, and the next run, with --rotate or without, leaves none of them alive", async () => {
  const stops = {
    "GitHub refuses a secret": [(env, name) => env === "staging" && name === READ_KEY, null],
    "GitHub refuses production's": [(env, name) => env === "production" && name === ADD_KEY, null],
    "GitHub refuses the last one": [(env, name, how) => env === "drift" && how !== "delete", null],
    "Backblaze won't delete an old key": [() => false, "b2_delete_key"],
    "Backblaze makes no key": [() => false, "b2_create_key"],
  };
  for (const [what, [ghStop, b2Stop]] of Object.entries(stops)) {
    for (const rotate of [true, false]) {
      let stopped = false;
      const b2 = fakeB2({ twist: (name, _b, a) => { if (stopped && name === b2Stop) throw Object.assign(new Error("no"), { status: 503, code: "service_unavailable" }); return a; } });
      const gh = fakeGh({ failOn: (...x) => stopped && ghStop(...x) });
      await go(b2, gh);
      const old = keysIn(gh.stored);
      stopped = true;
      assert.match((await go(b2, gh, { rotate: true })).error, /STOPPED PART-WAY: older keys may still work\. Finish with: development\/scripts\/backup\/outside-store\.sh --rotate$/, what);
      stopped = false;
      const r = await go(b2, gh, { rotate });
      assert.deepEqual([r.error, r.said.at(-1)], [null, "done"], what);
      for (const v of old) await assert.rejects(backblaze(v, b2.fetchImpl), /401/, `${what}, then rotate: ${rotate}`);
      for (const v of keysIn(gh.stored)) await backblaze(v, b2.fetchImpl);
      assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
    }
  }
});

test("security: given GitHub refuses to take one of the marks away, then the run says how to finish, a plain run doesn't claim to have replaced the keys, and --rotate leaves none of the old ones alive", async () => {
  for (const [refused, says] of [
    [`PRODUCTION_${LIST_KEY}`, "production: already set up; its keys are kept, and only --rotate replaces them"],
    [`STAGING_${LIST_KEY}`, "nothing to do: every key is already in GitHub, by name. To replace them, after a leak say, use --rotate"],
  ]) {
    let stopped = false;
    const b2 = fakeB2();
    const gh = fakeGh({ failOn: (env, name, how) => stopped && name === refused && how === "delete" });
    await go(b2, gh);
    const old = keysIn(gh.stored);
    stopped = true;
    assert.match((await go(b2, gh, { rotate: true })).error, /STOPPED PART-WAY: older keys may still work\. Finish with: .* --rotate$/);
    stopped = false;
    assert.ok((await go(b2, gh)).said.includes(says), refused);
    assert.equal((await go(b2, gh, { rotate: true })).error, null);
    for (const v of old) await assert.rejects(backblaze(v, b2.fetchImpl), /401/, refused);
    assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
  }
});

test("given Backblaze can't answer while a key is tried, then that isn't taken for a refusal", async () => {
  const b2 = fakeB2({ busy: "b2_delete_file_version" });
  const gh = fakeGh();
  assert.match((await go(b2, gh)).error, /b2_delete_file_version answered 503/);
  assert.deepEqual([b2.made(), gh.stored.staging], [[], {}]);
});

test("security: given a bucket someone loosened, then its lock, privacy and limit are put back before a key is made for it", async () => {
  for (const loosen of [(b) => (b.bucketType = "allPublic"), (b) => (b.lifecycleRules = []), (b) => (b.fileLockConfiguration.value.defaultRetention = { mode: null, period: null }), (b) => (b.fileLockConfiguration.value.defaultRetention.period.duration = 2), (b) => b.lifecycleRules.push({ fileNamePrefix: "", daysFromUploadingToHiding: 1, daysFromHidingToDeleting: 1 })]) {
    const [b2, gh] = [fakeB2(), fakeGh()];
    await go(b2, gh);
    const sound = structuredClone(b2.buckets[1]);
    loosen(b2.buckets[1]);
    const r = await go(b2, gh, { rotate: true });
    assert.equal(r.error, null);
    assert.ok(r.said.includes("production: bucket put right; a file can't be deleted for 30 day(s)"));
    assert.deepEqual(b2.buckets[1], sound);
  }
});

test("security: given Backblaze doesn't take the lock, then no key is made for that bucket", async () => {
  const b2 = fakeB2({ twist: (name, _b, a) => (name === "b2_list_buckets" && a.buckets[0] ? { buckets: [{ ...a.buckets[0], fileLockConfiguration: { isClientAuthorizedToRead: true, value: { isFileLockEnabled: false } } }] } : a) });
  const gh = fakeGh();
  assert.match((await go(b2, gh)).error, /staging: the bucket's lock or its rules aren't as asked for, so no key was made/);
  assert.deepEqual([b2.made(), gh.stored.staging], [[], {}]);
});

test("security: given a key that isn't the master key, or doesn't read, then nothing is changed", async () => {
  const b2 = fakeB2();
  b2.keys.set("0a".repeat(12) + "1", { name: "some-key", secret: "limited", capabilities: ["listBuckets", "writeFiles"], bucketIds: null, namePrefix: null });
  for (const [answers, why] of [
    [["0a".repeat(12) + "1", "limited"], /that key can't .*writeKeys.*: it isn't the master key; nothing was changed/],
    [[MASTER.id, "sentinel-wrong"], /b2_authorize_account answered 401 \(unauthorized\)/],
    [["sentinel-not-an-id", "sentinel-x"], /doesn't read as <key id>:<key>/],
  ]) {
    const gh = fakeGh();
    assert.match((await go(b2, gh, { answers })).error, why);
    assert.deepEqual([b2.buckets, gh.stored], [[], { staging: {}, production: {}, drift: {} }]);
  }
});

test("security: given new keys that fail their trial, then none is stored, they are deleted, and the ones in use still work", async () => {
  const wider = (name, body, a) => {
    if (name === "b2_create_key" && twisted && body.keyName.endsWith("-add")) b2.keys.get(a.applicationKeyId).capabilities = ["writeFiles", "listFiles"];
    return a;
  };
  const unlocked = (name, _b, a) => (twisted && name === "b2_list_file_names" ? { files: a.files.map((f) => ({ ...f, fileRetention: { value: { mode: null } } })), nextFileName: null } : a);
  const unseen = (name, _b, a) => (twisted && name === "b2_list_file_versions" ? { files: [] } : a);
  const refused = (name, _b, a) => {
    if (twisted && name === "b2_get_upload_url") throw Object.assign(new Error("no"), { status: 403, code: "cap_exceeded" });
    return a;
  };
  let twisted, b2;
  for (const [twist, why] of [[wider, /the adding key can do more than add files/], [unlocked, /a file added with the new key isn't locked/], [unseen, /the reading key doesn't see the new file/], [refused, /b2_get_upload_url answered 403 \(cap_exceeded\)/]]) {
    twisted = false;
    b2 = fakeB2({ twist });
    const gh = fakeGh();
    assert.equal((await go(b2, gh)).error, null);
    const before = structuredClone(gh.stored);
    twisted = true;
    assert.match((await go(b2, gh, { rotate: true })).error, why);
    // The marks that say "done" are gone until a run finishes; what the Worker and a restore use stays.
    assert.deepEqual(gh.stored, { ...before, drift: {} });
    assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
    await backblaze(before.staging[ADD_KEY], b2.fetchImpl);
  }
});

test("given GitHub stops answering half way through storing, then the next run finishes and leaves three keys for each", async () => {
  let down = true;
  const [b2, gh] = [fakeB2(), fakeGh({ failOn: (env, name) => down && env === "staging" && name === READ_KEY })];
  assert.match((await go(b2, gh)).error, /gh secret set POLYPHONY_BACKUP_OUTSIDE_READ_KEY --env staging failed\. Not finished; run it again$/);
  down = false;
  assert.equal((await go(b2, gh)).error, null);
  assert.deepEqual(b2.made(), [...names("production"), ...names("staging")]);
  for (const env of ["staging", "production"]) for (const k of [ADD_KEY, READ_KEY]) await backblaze(gh.stored[env][k], b2.fetchImpl);
});

test("given GitHub's environments aren't there yet, then it says so before it asks for anything", async () => {
  const r = await go(fakeB2(), fakeGh({ missing: ["production", "drift"] }));
  assert.deepEqual([r.error, r.asked], ["GitHub has no production or drift environment; run the bootstrap first", 0]);
});

test("given the Cloudflare buckets' own locks, then Backblaze's are as long, and no copy can pass 90 days there", () => {
  for (const env of ["staging", "production"]) {
    const keep = /backup\s*=\s*\{[\s\S]*?lock_days\s*=\s*(\d+)[\s\S]*?delete_days\s*=\s*(\d+)/.exec(readFileSync(join(REPO, `infra/roots/${env}/terraform.tfvars`), "utf8"));
    assert.equal(LOCK_DAYS[env], Number(keep[1]), env);
    // Backblaze applies a rule once a day: up to a day late to hide, and again to delete.
    for (const r of LIFECYCLE) assert.ok(r.daysFromUploadingToHiding + r.daysFromHidingToDeleting + 2 <= Number(keep[2]), env);
  }
});

test("given settings.json, then every key the setup stores is a secret of the environment it goes to", () => {
  const { environments } = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const env of ["staging", "production"]) for (const k of keysOf(env)) assert.ok(environments[k.home].secrets.includes(k.secret), `${k.home}: ${k.secret}`);
});

test("given more files than a page, then listSets reads them all, and a page that repeats is refused", async () => {
  const pages = { "": ["a", "b", "c"], c: ["c", "d", null] };
  const store = (next) => ({ call: async (_n, b) => { const [x, y, n] = pages[b.startFileName ?? ""]; return { files: [{ fileName: x }, { fileName: y }], nextFileName: next ?? n }; } });
  assert.deepEqual([...(await listSets(store(), "b")).keys()], ["a", "b", "c", "d"]);
  await assert.rejects(listSets(store("c"), "b"), /the same page twice/);
});

test("security: given CI, or no terminal, then the setup refuses before it asks for a key", () => {
  const sh = join(REPO, "development/scripts/backup/outside-store.sh");
  const { CI: _c, GITHUB_ACTIONS: _g, ...env } = process.env;
  const at = (over) => spawnSync(sh, [], { env: { ...env, ...over }, encoding: "utf8", input: "" });
  for (const over of [{ CI: "true" }, { GITHUB_ACTIONS: "true" }]) {
    const r = at(over);
    assert.deepEqual([r.status, r.stdout], [1, ""]);
    assert.match(r.stderr, /refusing to run on CI/);
  }
  const r = at({});
  assert.deepEqual([r.status, r.stdout], [2, ""]);
  assert.match(r.stderr, /a terminal/);
});
