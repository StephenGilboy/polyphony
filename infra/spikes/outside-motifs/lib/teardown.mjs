// Removes exactly what deploy.mjs recorded, then checks that it is gone.
import { BUCKETS, DATABASES, LOCK_RULE, WORKERS, api, forgetRun, readState, refuseCi, wrangler } from "./shared.mjs";

refuseCi();
const state = readState();
if (!state || state.local) { forgetRun(); console.log("nothing deployed"); process.exit(0); }
const { account } = state;
const problems = [];
const step = async (what, fn) => { try { await fn(); } catch (e) { if (e.status !== 404) problems.push(`${what}: ${String(e.stderr ?? e.message).slice(0, 300)}`); } };

// The kit's own Worker empties the files bucket 500 at a time; one API call per file would hit Cloudflare's rate limit.
if (state.origins.segue) {
  for (const motif of ["good", "bad"]) {
    await fetch(`${state.origins.segue}/wipeFiles`, { method: "POST", headers: { "x-run-key": state.keys.runKey, "content-type": "application/json" }, body: JSON.stringify({ motif }), signal: AbortSignal.timeout(60000) }).catch(() => null);
  }
}
for (const name of [...state.workers].reverse()) await step(name, () => api(account, "DELETE", `/workers/scripts/${name}?force=true`));
for (const [slot, id] of Object.entries(state.dbIds)) await step(DATABASES[slot], () => api(account, "DELETE", `/d1/database/${id}`));
if (state.buckets.includes(BUCKETS.copies)) await step("lock rule", () => wrangler(account, ["r2", "bucket", "lock", "remove", BUCKETS.copies, "--name", LOCK_RULE]));
for (const name of state.buckets) {
  await step(name, async () => {
    for (;;) {
      const page = await api(account, "GET", `/r2/buckets/${name}/objects?per_page=500`);
      if (!page.length) break;
      for (const o of page) await api(account, "DELETE", `/r2/buckets/${name}/objects/${encodeURIComponent(o.key)}`);
    }
    await api(account, "DELETE", `/r2/buckets/${name}`);
  });
}
const [scripts, databases, { buckets }] = await Promise.all([
  api(account, "GET", "/workers/scripts"), api(account, "GET", "/d1/database?per_page=1000&name=segue-spike"), api(account, "GET", "/r2/buckets?name_contains=segue-spike"),
]);
const left = [
  ...scripts.filter((s) => Object.values(WORKERS).includes(s.id)).map((s) => s.id),
  ...databases.filter((d) => Object.values(DATABASES).includes(d.name)).map((d) => d.name),
  ...buckets.filter((b) => Object.values(BUCKETS).includes(b.name)).map((b) => b.name),
];
if (left.length || problems.length) {
  console.error(`still there: ${left.join(", ") || "nothing"}\n${problems.join("\n")}`);
  process.exit(1);
}
forgetRun();
console.log("removed: every segue-spike-* Worker, database and bucket is gone");
