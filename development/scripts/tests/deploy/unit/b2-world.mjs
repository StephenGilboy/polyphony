// Backblaze's API and GitHub's secrets, as far as the scripts use them
// (OPS-0005): for the tests of the setup, and of a copy brought back.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const ACCOUNT = "0a0a0a0a0a0a";
export const MASTER = { id: ACCOUNT, secret: "sentinel-master" };
const ALL = ["listKeys", "writeKeys", "deleteKeys", "listBuckets", "writeBuckets", "readBucketRetentions", "writeBucketRetentions", "listFiles", "readFiles", "writeFiles", "deleteFiles", "readFileRetentions"];
/** What each call needs of a key, as Backblaze's pages say. */
const NEEDS = { b2_list_keys: "listKeys", b2_create_key: "writeKeys", b2_delete_key: "deleteKeys", b2_list_buckets: "listBuckets", b2_create_bucket: "writeBuckets", b2_update_bucket: "writeBuckets", b2_get_upload_url: "writeFiles", b2_hide_file: "writeFiles", b2_list_file_names: "listFiles", b2_list_file_versions: "listFiles", b2_delete_file_version: "deleteFiles" };

/** Backblaze, as far as the setup uses it. `twist(name, body, answer)` may change an answer, or throw one. */
export function fakeB2({ twist = (_n, _b, a) => a, busy = null, page = 1000 } = {}) {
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
    // By name, newest first, and never more than `page` at a time.
    b2_list_file_versions(b, k) {
      const all = seen(k, { ...b, prefix: b.prefix ?? "" }).toSorted((x, y) => (x.fileName < y.fileName ? -1 : x.fileName > y.fileName ? 1 : 0));
      const from = b.startFileName === undefined ? 0 : all.findIndex((f) => f.fileName === b.startFileName && f.fileId === b.startFileId);
      const next = all[from + Math.min(page, b.maxFileCount)];
      return { files: all.slice(from, from + Math.min(page, b.maxFileCount)).map(({ bytes: _, ...f }) => f), nextFileName: next?.fileName ?? null, nextFileId: next?.fileId ?? null };
    },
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
      return Response.json({ accountId: ACCOUNT, authorizationToken: id, apiInfo: { storageApi: { apiUrl: "https://api.test", downloadUrl: "https://files.test", allowed: { buckets: k.bucketIds?.map((b) => ({ id: b, name: null })) ?? null, capabilities: k.capabilities, namePrefix: k.namePrefix } } } });
    }
    if (url.startsWith("https://pod.test/")) {
      assert.equal(auth, "upload-token");
      const bucketId = url.split("/").at(-1);
      assert.equal(init.headers["X-Bz-Content-Sha1"], createHash("sha1").update(init.body).digest("hex"));
      const held = buckets.find((b) => b.bucketId === bucketId).fileLockConfiguration.value.defaultRetention;
      const f = { fileName: decodeURIComponent(init.headers["X-Bz-File-Name"]), bucketId, fileId: `f${files.length}`, action: "upload", contentLength: init.body.length, uploadTimestamp: 1, lock: { mode: held.mode }, bytes: new Uint8Array(init.body) };
      files.unshift(f);
      return Response.json(f);
    }
    if (url.startsWith("https://files.test/b2api/v4/b2_download_file_by_id?fileId=")) {
      const k = keys.get(auth);
      const f = files.find((x) => x.fileId === decodeURIComponent(url.split("=")[1]) && x.action === "upload");
      calls.push(["b2_download_file_by_id", k.name, f?.fileName]);
      if (out.busy === "b2_download_file_by_id") return no(out.status, "service_unavailable");
      if (!k.capabilities.includes("readFiles") || !k.bucketIds.includes(f?.bucketId)) return no(401, "unauthorized");
      return new Response(f.bytes);
    }
    const name = url.replace("https://api.test/b2api/v4/", "");
    const body = JSON.parse(init.body);
    const k = keys.get(auth);
    calls.push([name, auth === MASTER.id ? "master" : k.name, body]);
    if (name === out.busy) return no(out.status, "service_unavailable");
    const place = body.prefix ?? body.fileName;
    if (!k.capabilities.includes(NEEDS[name]) || (k.bucketIds !== null && !k.bucketIds.includes(body.bucketId)) || (k.namePrefix !== null && place !== undefined && !place.startsWith(k.namePrefix))) return no(401, "unauthorized");
    try {
      return Response.json(twist(name, body, act[name](body, k)));
    } catch (e) {
      return e.code === undefined ? Promise.reject(e) : no(e.status, e.code);
    }
  };
  const out = { busy, status: 503, keys, buckets, files, calls, fetchImpl, made: () => [...keys].filter(([id]) => id !== MASTER.id).map(([, k]) => k.name).sort() };
  return out;
}

export function fakeGh({ missing = [], failOn = () => false } = {}) {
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
