// Backblaze B2's own API (OPS-0005 PR 5, D-399), as the scripts use it: the
// one-time setup (outside-store.mjs), the daily check (copies.mjs) and a
// deploy that brings a copy back (bring-in.mjs). The
// `backup` Worker has its own few calls (edge/workers/backup/src/shell/outside.ts).
// Errors carry the call's name, the status and B2's short code, never a key,
// a token, or B2's message, which can quote what was sent.
// https://www.backblaze.com/apidocs, read 2026-12-23; the calls that list and
// fetch file versions, 2026-12-28.
import { isKey } from "./outside-key.mjs";

const AUTHORIZE = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account";
const CODE = /^[a-z0-9_]{1,40}$/;

async function answer(name, res) {
  const body = await res.json().catch(() => null);
  if (res.ok && body !== null) return body;
  const code = CODE.test(body?.code) ? body.code : "";
  throw Object.assign(new Error(`Backblaze ${name} answered ${res.status}${code === "" ? "" : ` (${code})`}`), { status: res.status, code });
}

/** The waits before the second and the third try of a restore, which a passing trouble shouldn't stop. */
const WAITS_MS = [2_000, 10_000];
const TIMEOUT_MS = 60_000;

/** Tries again when Backblaze is busy or doesn't answer; any other refusal stands. */
export async function patiently(ask, wait) {
  for (const ms of WAITS_MS) {
    try {
      return await ask();
    } catch (e) {
      if (e.status !== undefined && e.status !== 408 && e.status !== 429 && e.status < 500) throw e;
    }
    await wait(ms);
  }
  return ask().catch((e) => {
    // A failed connection's own words could name anything.
    throw e.status === undefined ? new Error("Backblaze did not answer") : e;
  });
}

/** Signs in with a key. -> { accountId, capabilities, buckets (ids, or null for all), prefix, call(name, body), upload(bucketId, name, bytes, sha1), download(fileId) } */
export async function backblaze(key, fetchImpl = globalThis.fetch) {
  if (!isKey(key)) throw new Error("the Backblaze key doesn't read as <key id>:<key>");
  const signIn = await answer("b2_authorize_account", await fetchImpl(AUTHORIZE, { headers: { Authorization: `Basic ${Buffer.from(key).toString("base64")}` } }));
  const { apiUrl, downloadUrl, allowed } = signIn.apiInfo.storageApi;
  const call = async (name, body) =>
    answer(name, await fetchImpl(`${apiUrl}/b2api/v4/${name}`, { method: "POST", headers: { Authorization: signIn.authorizationToken, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return {
    accountId: signIn.accountId,
    capabilities: [...allowed.capabilities].sort(),
    buckets: allowed.buckets?.map((b) => b.id) ?? null,
    prefix: allowed.namePrefix ?? null,
    call,
    async upload(bucketId, name, bytes, sha1) {
      const { uploadUrl, authorizationToken } = await call("b2_get_upload_url", { bucketId });
      return answer("b2_upload_file", await fetchImpl(uploadUrl, { method: "POST", headers: { Authorization: authorizationToken, "X-Bz-File-Name": encodeURI(name), "Content-Type": "application/octet-stream", "X-Bz-Content-Sha1": sha1 }, body: bytes }));
    },
    /** One version of a file, by its id, hidden or not. */
    async download(fileId) {
      const res = await fetchImpl(`${downloadUrl}/b2api/v4/b2_download_file_by_id?fileId=${encodeURIComponent(fileId)}`, { headers: { Authorization: signIn.authorizationToken }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) await answer("b2_download_file_by_id", res);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

/** Every file under sets/ that isn't hidden, by name, as B2 lists it. */
export async function listSets(store, bucketId) {
  const files = new Map();
  let startFileName = null;
  do {
    const page = await store.call("b2_list_file_names", { bucketId, prefix: "sets/", maxFileCount: 1000, ...(startFileName === null ? {} : { startFileName }) });
    for (const f of page.files) files.set(f.fileName, f);
    if (page.nextFileName !== null && page.nextFileName === startFileName) throw new Error("Backblaze b2_list_file_names gave the same page twice");
    startFileName = page.nextFileName;
  } while (startFileName !== null);
  return files;
}

/** Every uploaded version of every file under sets/, by name, oldest first: hidden ones too, since hiding deletes nothing. */
export async function listVersions(store, bucketId, wait) {
  const files = new Map();
  let from = {};
  do {
    const page = await patiently(() => store.call("b2_list_file_versions", { bucketId, prefix: "sets/", maxFileCount: 1000, ...from }), wait);
    for (const f of page.files) if (f.action === "upload") files.set(f.fileName, [{ id: f.fileId, size: f.contentLength }, ...(files.get(f.fileName) ?? [])]);
    if (page.nextFileName !== null && page.nextFileName === from.startFileName && page.nextFileId === from.startFileId) throw new Error("Backblaze b2_list_file_versions gave the same page twice");
    from = page.nextFileName === null ? null : { startFileName: page.nextFileName, startFileId: page.nextFileId };
  } while (from !== null);
  return files;
}
