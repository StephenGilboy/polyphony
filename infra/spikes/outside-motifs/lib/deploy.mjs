// Creates the kit in one Cloudflare account. Refuses if any of its names is
// already taken, so it can never adopt or overwrite something else.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BUCKETS, DATABASES, LOCK_RULE, WORKERS, api, makeKeys, readState, refuseCi, runDir, wrangler, wranglerEnv, writeConfigs, writeState } from "./shared.mjs";

refuseCi();
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!/^[0-9a-f]{32}$/.test(account ?? "")) throw new Error("set CLOUDFLARE_ACCOUNT_ID to the account to use");
if (readState()) throw new Error("a run is already recorded in .run/: run teardown first");

const keys = await makeKeys();
const state = { account, keys, dbIds: {}, buckets: [], workers: [], origins: {} };
const taken = [];
writeState(state);
const [scripts, databases, { buckets }] = await Promise.all([
  api(account, "GET", "/workers/scripts"), api(account, "GET", "/d1/database?per_page=1000&name=segue-spike"), api(account, "GET", "/r2/buckets?name_contains=segue-spike"),
]);
for (const n of Object.values(WORKERS)) if (scripts.some((s) => s.id === n)) taken.push(`Worker ${n}`);
for (const n of Object.values(DATABASES)) if (databases.some((d) => d.name === n)) taken.push(`database ${n}`);
for (const n of Object.values(BUCKETS)) if (buckets.some((b) => b.name === n)) taken.push(`bucket ${n}`);
if (taken.length) { rmSync(runDir, { recursive: true }); throw new Error(`already there: ${taken.join(", ")}`); }

for (const [slot, name] of Object.entries(DATABASES)) {
  state.dbIds[slot] = (await api(account, "POST", "/d1/database", { name })).uuid;
  writeState(state);
}
for (const name of Object.values(BUCKETS)) {
  // Cloudflare blocks a deleted bucket's name for about a minute.
  for (let i = 0; ; i++) {
    try { await api(account, "POST", "/r2/buckets", { name }); break; }
    catch (e) { if (e.status !== 409 || i > 8) throw e; await new Promise((s) => setTimeout(s, 15000)); }
  }
  state.buckets.push(name);
  writeState(state);
}
wrangler(account, ["r2", "bucket", "lock", "add", BUCKETS.copies, LOCK_RULE, "", "--retention-days", "1", "--force"]);

for (const part of ["collector", "service", "copies", "segue"]) {
  writeConfigs({ keys, dbIds: state.dbIds, origins: state.origins });
  const report = join(runDir, `${part}.out`);
  state.workers.push(WORKERS[part]);
  writeState(state);
  wrangler(account, ["deploy", "-c", `${part}.json`, "--secrets-file", `${part}.secrets.json`], { env: { ...wranglerEnv(account), WRANGLER_OUTPUT_FILE_PATH: report } });
  rmSync(join(runDir, `${part}.secrets.json`));
  if (part === "copies") continue;
  const target = readFileSync(report, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.type === "deploy")?.targets?.find((t) => t.includes("workers.dev"));
  if (!target) throw new Error(`no workers.dev address for ${part}`);
  state.origins[part] = new URL(target).origin;
  writeState(state);
}
for (const origin of Object.values(state.origins)) {
  // A new address can answer once and then fail again, so wait for 20 good answers in a row.
  for (let i = 0, row = 0; row < 20; i++) {
    const r = await fetch(origin + "/ledger", { headers: { "x-run-key": keys.runKey }, method: "POST", body: "{}" }).catch(() => null);
    // The Worker's own 404 says "not found"; Cloudflare's, before the address works, does not.
    if (r?.ok || (r && (await r.text()) === "not found")) { row++; await new Promise((s) => setTimeout(s, 500)); continue; }
    row = 0;
    if (i > 100) throw new Error("a workers.dev address never came up");
    await new Promise((s) => setTimeout(s, 3000));
  }
}
console.log("deployed: 4 Workers, 3 databases, 2 buckets, all named segue-spike-*");
