#!/usr/bin/env node
// The one-time setup of the copy outside Cloudflare (OPS-0005 PR 5, D-399),
// run by the Owner through outside-store.sh. For staging, then production, it
// makes a private Backblaze bucket whose files can't be changed or deleted by
// anyone for the lock's days, and three keys for it:
//
//   add    the `backup` Worker's: it can add files under sets/ and hide them
//   read   the deploy's, for a restore (bring-in.mjs), in that environment alone
//   list   the daily check's, in drift: names, sizes and locks, never contents
//
// Each key is tried before it is stored, straight into GitHub. The Owner's
// master key is asked for without echo, used here and stored nowhere.
// Safe to run again: what is there is kept, and only what is missing is made.
// An environment's list key is stored last, once its older keys are deleted,
// and both are taken away first by --rotate. So the next run finds a stopped one
// unfinished, unless GitHub refused to take one of the two away: then only
// --rotate finishes it, which is what a stopped --rotate always asks for.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { askHidden, realGh } from "../../bootstrap/lib/bootstrap.mjs";
import { backblaze } from "./backblaze.mjs";
import { ADD_KEY, LIST_KEY, READ_KEY, TRIAL, datedKey } from "./outside-key.mjs";

/** The days nobody can delete a copy: the Cloudflare bucket's own (infra/roots; a test holds them equal). */
export const LOCK_DAYS = Object.freeze({ staging: 1, production: 30 });
/**
 * The hard limit (D-396: never past 90 days). Backblaze applies its rules once
 * a day, so hiding and then deleting take up to three days beyond the 87. The
 * Worker hides a set at 30 days, once it has a newer one.
 */
export const LIFECYCLE = Object.freeze([{ fileNamePrefix: "sets/", daysFromUploadingToHiding: 87, daysFromHidingToDeleting: 1 }]);
const PREFIX = "sets/";
const ROTATE = "--rotate";

/** The keys an environment needs, and where each goes. The last one stored says that the environment is done. */
export const keysOf = (env) => [
  { use: "add", home: env, secret: ADD_KEY, capabilities: ["writeFiles"], prefix: PREFIX },
  { use: "read", home: env, secret: READ_KEY, capabilities: ["listFiles", "readFiles"], prefix: null },
  { use: "list", home: "drift", secret: `${env.toUpperCase()}_${LIST_KEY}`, capabilities: ["listFiles", "readFileRetentions"], prefix: PREFIX },
];
/** Bucket names are shared by every Backblaze customer, so ours ends in a mark of the account. */
export const bucketName = (env, accountId) => `polyphony-backup-${env}-${createHash("sha256").update(accountId).digest("hex").slice(0, 10)}`;

const NEEDED = ["deleteKeys", "listBuckets", "listKeys", "readBucketRetentions", "writeBucketRetentions", "writeBuckets", "writeKeys"];

/** Finds or makes an environment's bucket, and puts its lock and its lifecycle rule right. */
async function bucketFor(b2, env, log) {
  const name = bucketName(env, b2.accountId);
  const lock = { mode: "compliance", period: { duration: LOCK_DAYS[env], unit: "days" } };
  const find = async () => (await b2.call("b2_list_buckets", { accountId: b2.accountId, bucketName: name })).buckets[0];
  const sound = (b) => {
    const at = b.fileLockConfiguration?.value;
    const [rule, ...more] = b.lifecycleRules ?? [];
    return (
      b.bucketType === "allPrivate" && at?.isFileLockEnabled === true && at.defaultRetention?.mode === lock.mode && at.defaultRetention.period?.duration === lock.period.duration && at.defaultRetention.period.unit === lock.period.unit &&
      more.length === 0 && rule !== undefined && Object.entries(LIFECYCLE[0]).every(([k, v]) => rule[k] === v)
    );
  };
  let bucket = await find();
  if (bucket !== undefined && sound(bucket)) {
    log(`${env}: bucket kept`);
    return bucket.bucketId;
  }
  const made = bucket === undefined;
  if (made) bucket = await b2.call("b2_create_bucket", { accountId: b2.accountId, bucketName: name, bucketType: "allPrivate", fileLockEnabled: true });
  await b2.call("b2_update_bucket", { accountId: b2.accountId, bucketId: bucket.bucketId, bucketType: "allPrivate", fileLockEnabled: true, defaultRetention: lock, lifecycleRules: LIFECYCLE });
  bucket = await find();
  if (bucket === undefined || !sound(bucket)) throw new Error(`${env}: the bucket's lock or its rules aren't as asked for, so no key was made for it`);
  log(`${env}: bucket ${made ? "made" : "put right"}; a file can't be deleted for ${LOCK_DAYS[env]} day(s)`);
  return bucket.bucketId;
}

const refuses = async (attempt, what) => {
  try {
    await attempt();
  } catch (e) {
    if (e.status === 401) return;
    throw e;
  }
  throw new Error(`${what}; nothing more was stored`);
};

/** Tries the three keys on one small file, the way the Worker and the checks will use them. */
async function tryKeys(keys, bucketId, env, open) {
  const bytes = Buffer.from("Polyphony's setup wrote this to try its keys.\n");
  const { add, read, list } = Object.fromEntries(await Promise.all(Object.entries(keys).map(async ([use, key]) => [use, await open(key)])));
  // A locked file refuses a delete whoever asks, so what the key says it can do is held too.
  if (add.capabilities.join() !== "writeFiles") throw new Error(`${env}: the adding key can do more than add files; nothing more was stored`);
  const upload = () => add.upload(bucketId, TRIAL, bytes, createHash("sha1").update(bytes).digest("hex"));
  await upload();
  await add.call("b2_hide_file", { bucketId, fileName: TRIAL });
  const { fileId } = await upload();
  const listed = (await list.call("b2_list_file_names", { bucketId, prefix: TRIAL, maxFileCount: 1 })).files[0];
  if (listed?.fileRetention?.value?.mode !== "compliance") throw new Error(`${env}: a file added with the new key isn't locked; nothing more was stored`);
  const seen = (await read.call("b2_list_file_versions", { bucketId, prefix: TRIAL, maxFileCount: 1 })).files[0];
  if (seen?.fileId !== fileId) throw new Error(`${env}: the reading key doesn't see the new file; nothing more was stored`);
  await refuses(() => add.call("b2_list_file_names", { bucketId, prefix: PREFIX, maxFileCount: 1 }), `${env}: the adding key can list files`);
  await refuses(() => add.call("b2_delete_file_version", { fileName: TRIAL, fileId }), `${env}: the adding key can delete a file`);
  // Out of sight again: the daily check takes any file Cloudflare doesn't hold for someone else's.
  await add.call("b2_hide_file", { bucketId, fileName: TRIAL });
}

/** Every key of this account with one of these names. */
async function keysNamed(b2, names) {
  const found = [];
  let startApplicationKeyId = null;
  do {
    const page = await b2.call("b2_list_keys", { accountId: b2.accountId, maxKeyCount: 1000, ...(startApplicationKeyId === null ? {} : { startApplicationKeyId }) });
    found.push(...page.keys.filter((k) => names.includes(k.keyName)));
    startApplicationKeyId = page.nextApplicationKeyId;
  } while (startApplicationKeyId);
  return found;
}

/**
 * The whole run with its outside world passed in: gh (bootstrap.mjs's realGh),
 * open(key) -> backblaze(key), ask(prompt), log. rotate: replace every key.
 */
export async function setUp({ gh, open, ask, log, now = () => Math.floor(Date.now() / 1000), rotate = false }) {
  const environments = Object.keys(LOCK_DAYS);
  const gone = [];
  for (const env of [...environments, "drift"]) if (!(await gh.environmentExists(env))) gone.push(env);
  if (gone.length > 0) throw new Error(`GitHub has no ${gone.join(" or ")} environment; run the bootstrap first`);
  const have = Object.fromEntries(await Promise.all([...environments, "drift"].map(async (env) => [env, await gh.secretNames(env)])));
  const todo = environments.filter((env) => rotate || keysOf(env).some((k) => !have[k.home].includes(k.secret)));
  if (todo.length === 0) return log(`nothing to do: every key is already in GitHub, by name. To replace them, after a leak say, use ${ROTATE}`);

  const id = (await ask("Backblaze master key: its keyID (it won't show)")).trim();
  const b2 = await open(`${id}:${(await ask("Its applicationKey (it won't show)")).trim()}`);
  const lacks = NEEDED.filter((c) => !b2.capabilities.includes(c));
  if (lacks.length > 0) throw new Error(`that key can't ${lacks.join(", ")}: it isn't the master key; nothing was changed`);

  for (const env of environments) if (!todo.includes(env)) log(`${env}: already set up; its keys are kept, and only ${ROTATE} replaces them`);
  try {
    // Before anything else, for both: a stop after this loop can't look finished.
    if (rotate) for (const env of todo) for (const k of keysOf(env).slice(-1)) if (have[k.home].includes(k.secret)) await gh.deleteSecret(k.home, k.secret);
    for (const env of todo) await setUpOne({ gh, b2, open, log, now, env });
  } catch (e) {
    if (rotate) throw new Error(`${e.message}. STOPPED PART-WAY: older keys may still work. Finish with: development/scripts/backup/outside-store.sh ${ROTATE}`);
    throw new Error(`${e.message}. Not finished; run it again`);
  }
  log("done");
}

/** One environment: its bucket, three new keys, tried and stored, and every older one deleted. */
async function setUpOne({ gh, b2, open, log, now, env }) {
  const bucketId = await bucketFor(b2, env, log);
  const specs = keysOf(env).map((k) => ({ ...k, name: `polyphony-backup-${env}-${k.use}` }));
  const old = await keysNamed(b2, specs.map((k) => k.name));
  const made = {};
  const ids = [];
  try {
    for (const k of specs) {
      const key = await b2.call("b2_create_key", { accountId: b2.accountId, keyName: k.name, capabilities: k.capabilities, bucketIds: [bucketId], ...(k.prefix === null ? {} : { namePrefix: k.prefix }) });
      ids.push(key.applicationKeyId);
      made[k.use] = `${key.applicationKeyId}:${key.applicationKey}`;
    }
    await tryKeys(made, bucketId, env, open);
  } catch (e) {
    // Keys nobody stored are no use to anyone but a finder.
    for (const applicationKeyId of ids) await b2.call("b2_delete_key", { applicationKeyId }).catch(() => log(`${env}: a key that wasn't stored couldn't be deleted; delete it on Backblaze's Application Keys page`));
    throw e;
  }
  const last = specs.at(-1);
  for (const k of specs.slice(0, -1)) await gh.setSecret(k.home, k.secret, made[k.use]);
  for (const { applicationKeyId } of old) await b2.call("b2_delete_key", { applicationKeyId });
  await gh.setSecret(last.home, last.secret, datedKey(made[last.use], now()));
  log(`${env}: three keys made, tried and stored in GitHub (never shown)${old.length > 0 ? `; ${old.length} older one(s) deleted, so the nightly copy to Backblaze fails until the next ${env} deploy` : ""}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== ROTATE)) {
    console.error(`usage: outside-store.sh [${ROTATE}]`);
    process.exit(2);
  }
  try {
    const view = spawnSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { encoding: "utf8" });
    if (view.status !== 0) throw new Error("gh isn't logged in, or this isn't the repository's clone");
    await setUp({ gh: realGh({ repo: view.stdout.trim() }), open: (key) => backblaze(key), ask: askHidden, log: (l) => console.log(`outside-store: ${l}`), rotate: args.includes(ROTATE) });
  } catch (e) {
    console.error(`outside-store: ${e.message}`);
    process.exit(1);
  }
}
