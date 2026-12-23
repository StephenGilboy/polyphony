// The store outside Cloudflare: a Backblaze B2 bucket (OPS-0005 PR 5, D-399),
// through B2's own API, which needs no request signing. The key can add files
// under sets/ in that one bucket and hide them, and nothing else: it can't
// read, list or delete. Hiding is how an old copy is let go: the bucket's
// lifecycle rule deletes a hidden file, and its lock refuses that until the
// file's 30 days are over, whoever hid it.
//
// https://www.backblaze.com/apidocs/b2-upload-file and its neighbours, read 2026-12-23.
import { BackupError } from "@polyphony/backup";
import type { Clock } from "./night.ts";

const AUTHORIZE = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account";
/** `<key id>:<key>`, as the setup script stores it. */
const KEY = /^[0-9a-f]+:[\x21-\x7e]+$/;
const TIMEOUT_MS = 60_000;
/** All the time Backblaze gets in one night: a cron run is stopped at 15 minutes, and then says nothing. */
export const BUDGET_SECONDS = 6 * 60;
/** The waits before the second and the third try. */
const WAITS_MS = [2_000, 10_000];
/** What B2 answers when there is nothing left to hide. */
const NOT_THERE = ["already_hidden", "no_such_file", "not_found"];

export interface Outside {
  add(name: string, bytes: Uint8Array): Promise<void>;
  /** Lets a file go once its lock ends. One that isn't there is already gone. */
  hide(name: string): Promise<void>;
}
interface UploadUrl {
  readonly uploadUrl: string;
  readonly authorizationToken: string;
}

const passing = (status: number) => status === 408 || status === 429 || status >= 500;

/** B2's code for a refusal, only ever compared, never repeated. */
async function codeOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === "string" ? body.code : "";
}

/** Signs in and finds the one bucket the key is for. Throws in this file's own words, which name no key. */
export async function openOutside(credential: string, clock: Clock): Promise<Outside> {
  if (!KEY.test(credential)) throw new BackupError("outside key does not read");

  const until = clock.now() + BUDGET_SECONDS;
  /** Asks until an answer isn't a passing trouble. `again` says which other answers are worth another try. */
  const ask = async (request: () => Promise<Response>, again: (status: number) => boolean = () => false): Promise<Response> => {
    for (const wait of [...WAITS_MS, null]) {
      if (clock.now() > until) throw new BackupError("outside store took too long");
      const res = await request().catch(() => null);
      if (res !== null && !passing(res.status) && !again(res.status)) return res;
      await res?.body?.cancel();
      if (wait !== null) await clock.wait(wait);
    }
    throw new BackupError("outside store did not answer");
  };
  const send = (url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const refusal = (status: number) => new BackupError(status === 401 ? "outside key was refused" : status === 403 ? "outside store is over its limit" : "outside store refused a file");

  const signIn = await ask(() => send(AUTHORIZE, { headers: { authorization: `Basic ${btoa(credential)}` } }));
  if (!signIn.ok) throw refusal(signIn.status);
  const account = (await signIn.json()) as { authorizationToken: string; apiInfo: { storageApi: { apiUrl: string; allowed: { buckets: readonly { id: string }[] | null } } } };
  const { apiUrl, allowed } = account.apiInfo.storageApi;
  const [bucket, ...others] = allowed.buckets ?? [];
  if (bucket === undefined || others.length > 0) throw new BackupError("outside key is not for one bucket");
  const authorization = account.authorizationToken;

  let upload: UploadUrl | null = null;
  const uploadOnce = async (name: string, bytes: Uint8Array, sha1: string): Promise<Response> => {
    if (upload === null) {
      const res = await send(`${apiUrl}/b2api/v4/b2_get_upload_url?bucketId=${encodeURIComponent(bucket.id)}`, { headers: { authorization } });
      if (!res.ok) return res;
      upload = (await res.json()) as UploadUrl;
    }
    const { uploadUrl, authorizationToken } = upload;
    // Used up unless it works: B2 wants a new address after any trouble with one.
    upload = null;
    const res = await send(uploadUrl, {
      method: "POST",
      headers: { authorization: authorizationToken, "x-bz-file-name": encodeURI(name), "content-type": "application/octet-stream", "x-bz-content-sha1": sha1 },
      body: bytes as BodyInit,
    });
    if (res.ok) upload = { uploadUrl, authorizationToken };
    return res;
  };

  return {
    async add(name, bytes) {
      const sha1 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", bytes as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");
      // An upload address runs out by answering 401, which a new one puts right.
      const res = await ask(() => uploadOnce(name, bytes, sha1), (status) => status === 401);
      if (!res.ok) throw refusal(res.status);
      // Something in between can answer 200 too.
      const stored = (await res.json().catch(() => null)) as { contentSha1?: unknown } | null;
      if (stored?.contentSha1 !== sha1) throw new BackupError("outside store answered wrongly");
    },
    async hide(name) {
      const res = await ask(() => send(`${apiUrl}/b2api/v4/b2_hide_file`, { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify({ bucketId: bucket.id, fileName: name }) }));
      if (!res.ok && !NOT_THERE.includes(await codeOf(res))) throw refusal(res.status);
    },
  };
}
