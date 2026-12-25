// Backblaze B2's own API (OPS-0005 PR 5, D-399), as the scripts use it: the
// one-time setup (outside-store.mjs) and the daily check (copies.mjs). The
// `backup` Worker has its own few calls (edge/workers/backup/src/shell/outside.ts).
// Errors carry the call's name, the status and B2's short code, never a key,
// a token, or B2's message, which can quote what was sent.
// https://www.backblaze.com/apidocs, read 2026-12-23.
import { isKey } from "./outside-key.mjs";

const AUTHORIZE = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account";
const CODE = /^[a-z0-9_]{1,40}$/;

async function answer(name, res) {
  const body = await res.json().catch(() => null);
  if (res.ok && body !== null) return body;
  const code = CODE.test(body?.code) ? body.code : "";
  throw Object.assign(new Error(`Backblaze ${name} answered ${res.status}${code === "" ? "" : ` (${code})`}`), { status: res.status, code });
}

/** Signs in with a key. -> { accountId, capabilities, buckets (ids, or null for all), prefix, call(name, body), upload(bucketId, name, bytes, sha1) } */
export async function backblaze(key, fetchImpl = globalThis.fetch) {
  if (!isKey(key)) throw new Error("the Backblaze key doesn't read as <key id>:<key>");
  const signIn = await answer("b2_authorize_account", await fetchImpl(AUTHORIZE, { headers: { Authorization: `Basic ${Buffer.from(key).toString("base64")}` } }));
  const { apiUrl, allowed } = signIn.apiInfo.storageApi;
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
