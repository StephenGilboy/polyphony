#!/usr/bin/env node
// The daily check of both environments' backups (lib/copies.mjs), run by
// development/scripts/deploy/copies.sh in the drift environment with the
// read-only token and, for the copies at Backblaze, a key that lists files and
// can't open them. It writes nothing, and prints components, stores and
// times, never a key, a count or anything from inside a copy.
import { pathToFileURL } from "node:url";
import { cfApi } from "../deploy/lib/cf-api.mjs";
import { VERIFYING_KEYS } from "./lib/recovery-keys.mjs";
import { backblaze, listSets } from "./lib/backblaze.mjs";
import { HELD_BACK, checkCopies, checkOutside } from "./lib/copies.mjs";
import { LIST_KEY, readDatedKey } from "./lib/outside-key.mjs";

const RUNBOOK = "development/runbooks/restore.md";

/** The exit code: 0 only when both environments were read and every copy is right. */
export async function run({ env, api, now, say, started, startedOutside, open = backblaze, heldBack = HELD_BACK }) {
  let bad = false;
  for (const environment of ["staging", "production"]) {
    const name = `${environment.toUpperCase()}_${VERIFYING_KEYS}`;
    try {
      if (!env[name]) throw new Error(`${name} is not set; run the bootstrap (D-397)`);
      const bucket = `polyphony-backup-${environment}`;
      // Listed once, so both checks judge the same files.
      const inside = await api.r2List(bucket, "sets/");
      const copies = { list: async () => inside, get: (key) => api.r2Get(bucket, key) };
      const { problems, note } = await checkCopies({
        environment,
        bucket: copies,
        workerMadeAt: await api.workerMadeAt(bucket),
        verifyingKeys: env[name],
        now,
        started,
      });
      for (const p of problems) say(`::error::${environment}: ${p} See ${RUNBOOK}.`);
      if (problems.length === 0) say(`${environment}: ok, ${note}`);
      bad ||= problems.length > 0;
      if (heldBack.includes(environment)) say(`${environment}: nothing goes to Backblaze yet (FU-904)`);
      else bad = (await outsideIsBad({ env, environment, bucket: copies, verifyingKeys: env[name], now, say, started: startedOutside, open })) || bad;
    } catch (e) {
      // One environment that can't be read never hides the other.
      say(`::error::${environment}: its copies could not be checked: ${e.message}. See ${RUNBOOK}.`);
      bad = true;
    }
  }
  return bad ? 1 : 0;
}

/** The same environment's copies at Backblaze, a problem of their own beside the others. */
async function outsideIsBad({ env, environment, bucket, verifyingKeys, now, say, started, open }) {
  const name = `${environment.toUpperCase()}_${LIST_KEY}`;
  try {
    if (!env[name]) throw new Error(`${name} is not set; run development/scripts/backup/outside-store.sh (D-399)`);
    const dated = readDatedKey(env[name]);
    if (dated === null) throw new Error(`${name} doesn't read; run outside-store.sh --rotate`);
    const store = await open(dated.key);
    if (store.buckets?.length !== 1) throw new Error(`${name} is not a key for one bucket`);
    const { problems, note } = await checkOutside({ environment, outside: await listSets(store, store.buckets[0]), bucket, setUpAt: dated.madeAt, verifyingKeys, now, started });
    for (const p of problems) say(`::error::${environment}: ${p} See ${RUNBOOK}.`);
    if (problems.length === 0) say(`${environment}: ok, ${note}`);
    return problems.length > 0;
  } catch (e) {
    say(`::error::${environment}: its copies at Backblaze could not be checked: ${e.message}. See ${RUNBOOK}.`);
    return true;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const api = cfApi({ token: process.env.CLOUDFLARE_API_TOKEN_READONLY, accountId: process.env.CLOUDFLARE_ACCOUNT_ID });
  process.exitCode = await run({ env: process.env, api, now: Math.floor(Date.now() / 1000), say: console.log });
}
