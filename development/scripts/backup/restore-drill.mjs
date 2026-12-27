// The restore drill's command. It only reads from Cloudflare and GitHub, and
// everything it opens stays in one private folder on this machine, deleted
// when it ends. The runbook is restore-drill.md.
//
//   node development/scripts/backup/restore-drill.mjs --rehearse   a made-up site and throwaway keys
//   node development/scripts/backup/restore-drill.mjs --check      what this machine lacks for the real one
//   node development/scripts/backup/restore-drill.mjs              production's newest copies; asks for the recovery key
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { cfApi } from "../deploy/lib/cf-api.mjs";
import { fetchCopies, recoveryKeyProblem, restoreSite, stopwatch } from "./drill/drill.mjs";
import { madeUpCopies, rehearsalSettings } from "./drill/rehearsal.mjs";
import { REPO, buildGaps, buildWorkers } from "./drill/site.mjs";
import { PUBLIC_VARS, standIns } from "./drill/stand-ins.mjs";
import { DECLARATIONS } from "./lib/copies.mjs";
import { VERIFYING_KEYS } from "./lib/recovery-keys.mjs";

const ENVIRONMENT = "production";
const say = (line = "") => console.log(line);

const quiet = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: join(REPO, "edge"), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_WRITE_LOGS: "false", NO_COLOR: "1" } });
  return r.status === 0 ? r.stdout : null;
};
const wrangler = (...args) => quiet("node_modules/.bin/wrangler", args);

/** The caller's own Cloudflare sign-in, for two kinds of read. Never printed or written. */
function cloudflare() {
  const token = wrangler("auth", "token", "--json");
  if (token === null) return null;
  try {
    return JSON.parse(token).token ?? null;
  } catch {
    return null;
  }
}

/** The account that holds the copies: the one named in the environment, or the only one whose bucket can be listed. */
async function readBucket(token) {
  const bucket = `polyphony-backup-${ENVIRONMENT}`;
  const listed = await fetch("https://api.cloudflare.com/client/v4/accounts?per_page=50", { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => null);
  const ids = process.env.CLOUDFLARE_ACCOUNT_ID ? [process.env.CLOUDFLARE_ACCOUNT_ID] : (listed?.result ?? []).map((a) => a.id);
  for (const accountId of ids) {
    const api = cfApi({ token, accountId });
    const files = await api.r2List(bucket, "sets/").catch(() => null);
    if (files !== null) return { list: async () => files, get: (key) => api.r2Get(bucket, key) };
  }
  return null;
}

const readVars = () => Object.fromEntries(PUBLIC_VARS.map((n) => [n, quiet("gh", ["variable", "get", n, "--env", ENVIRONMENT])?.replace(/\n$/, "")]).filter(([, v]) => v !== undefined));

/** Everything the real drill needs from this machine -> { gaps, vars, bucket }. */
async function preflight() {
  const gaps = buildGaps();
  const vars = readVars();
  const missing = PUBLIC_VARS.filter((n) => vars[n] === undefined && !n.includes("STAGING"));
  if (missing.length > 0) gaps.push(`gh can't read ${missing.length} of production's variables (${missing.join(", ")}): gh auth login`);
  const token = gaps.length > 0 ? null : cloudflare();
  if (gaps.length === 0 && token === null) gaps.push("wrangler isn't signed in: cd edge && node_modules/.bin/wrangler login");
  const bucket = token === null ? null : await readBucket(token);
  if (token !== null && bucket === null) gaps.push("this Cloudflare sign-in can't list the copies; set CLOUDFLARE_ACCOUNT_ID to the account that holds them");
  return { gaps, vars, bucket };
}

/** One line typed at the terminal; `hidden` never echoes it. */
export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
    rl.on("SIGINT", () => {
      rl.close();
      reject(new Error("stopped"));
    });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
    if (hidden) rl._writeToOutput = () => {};
  });
}

function report({ checks, migrated, copies, watch }) {
  const seconds = (waiting) => watch.steps.filter((s) => s.waiting === waiting).reduce((n, s) => n + s.seconds, 0);
  say("\nReport (safe to share: it says nothing of what the copies hold)");
  for (const c of copies) {
    say(`  ${c.component}: copy ${c.set}${c.tooLarge.length > 0 ? `; LEFT OUT as too large: ${c.tooLarge.join(", ")}` : ""}${(migrated[c.component] ?? []).length > 0 ? `; then migrated: ${migrated[c.component].join(", ")}` : ""}`);
    for (const p of c.passedOver) say(`    newer copy passed over, ${p.set}: ${p.reason}`);
  }
  for (const c of checks) say(`  ${c.ok ? "ok  " : "FAIL"}  ${c.name}${c.ok ? "" : `: ${c.why}`}`);
  say(`  the machine's time ${seconds(false).toFixed(1)} s, waiting for a person ${seconds(true).toFixed(1)} s`);
}

export async function main(argv) {
  const rehearse = argv.includes("--rehearse");
  if (argv.some((a) => !["--rehearse", "--check"].includes(a))) throw new Error("usage: restore-drill.mjs [--rehearse | --check]");
  if (argv.includes("--check")) {
    const { gaps } = await preflight();
    for (const g of gaps) say(`missing: ${g}`);
    if (gaps.length === 0) say("ready: this machine can run the drill");
    return gaps.length === 0 ? 0 : 1;
  }
  if (!rehearse && !process.stdin.isTTY) throw new Error("run this in a terminal of your own: it asks for the recovery key, which must not come from a file or an agent");
  const dir = mkdtempSync(join(tmpdir(), "polyphony-drill-"));
  chmodSync(dir, 0o700);
  // Miniflare keeps files of its own in the temporary folder too.
  process.env.TMPDIR = dir;
  let site;
  // Whatever ends the run, nothing it opened stays behind.
  process.on("exit", () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => process.exit(130));
  const watch = stopwatch(say);
  const bundles = join(dir, "bundles");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  try {
    let settings, bucket;
    let liveHome = null;
    if (rehearse) {
      const gaps = buildGaps();
      if (gaps.length > 0) throw new Error(gaps.join("\n"));
      settings = rehearsalSettings(ENVIRONMENT);
    } else {
      const ready = await watch.step("check this machine", preflight);
      if (ready.gaps.length > 0) throw new Error(ready.gaps.join("\n"));
      bucket = ready.bucket;
      settings = { vars: { ...standIns(), ...ready.vars } };
    }
    await watch.step("build the six Workers", async () => buildWorkers(bundles, ENVIRONMENT));
    if (rehearse) ({ bucket, liveHome } = await watch.step("make up a site, publish to it and copy it (rehearsal only)", () => madeUpCopies({ environment: ENVIRONMENT, settings, bundles, dir: join(dir, "source"), commit, declarations: DECLARATIONS })));
    const copies = await watch.step("fetch the newest copies, still sealed, and check their signatures", () => fetchCopies({ environment: ENVIRONMENT, bucket, vars: settings.vars }));
    if (!rehearse) {
      liveHome = await watch.step("read the live home page, as any visitor does", async () => (await fetch(`https://${settings.vars.POLYPHONY_PRODUCTION_HOST}/`)).text());
      await watch.wait("the recovery key and the Owner's address", async () => {
        settings.recoveryKey = await ask("Production's Owner recovery key (nothing shows as you paste it): ", { hidden: true });
        const problem = recoveryKeyProblem(ENVIRONMENT, settings.recoveryKey, settings.vars[VERIFYING_KEYS]);
        if (problem !== null) throw new Error(problem);
        settings.ownerEmail = await ask("The address you sign in to the site with (nothing shows either): ", { hidden: true });
      });
    }
    const { site: started, checks, migrated } = await restoreSite({ environment: ENVIRONMENT, copies, ...settings, bundles, dir: join(dir, "scratch"), commit, liveHome, watch });
    site = started;
    report({ checks, migrated, copies, watch });
    if (!rehearse) {
      say(`\nThe scratch site is at ${site.url}, for this machine alone.`);
      await ask("Look around, then press Enter to delete it: ");
    }
    return checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await site?.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    say("\nDeleted: the scratch site and everything that was opened.");
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(`Stopped: ${e.message}`);
    process.exitCode = 2;
  }
}
