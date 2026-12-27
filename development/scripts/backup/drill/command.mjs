// What the drill's command does, step by step. `sources` is where it reads
// from, so that its tests can run the whole of it on a made-up site.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackupError } from "../../../../edge/packages/backup/src/index.ts";
import { DECLARATIONS } from "../lib/copies.mjs";
import { VERIFYING_KEYS } from "../lib/recovery-keys.mjs";
import { addressProblem, copyChecks, fetchCopies, openCopies, recoveryKeyProblem, restoreSite, signedByKeyProblem, stopwatch } from "./drill.mjs";
import { madeUpCopies, rehearsalSettings } from "./rehearsal.mjs";
import { REPO, buildGaps, settingsFor } from "./site.mjs";
import { REAL } from "./sources.mjs";
import { standIns } from "./stand-ins.mjs";
import { DrillError, STOPPED } from "./terminal.mjs";

const ENVIRONMENT = "production";
const TRIES = 5;

/** One answer from the process that keeps the terminal. */
async function askOnce(terminal, question) {
  const { answer, stopped } = await terminal.ask(question);
  if (stopped === true) throw new DrillError(STOPPED);
  return answer;
}

/** Asks until `problemOf` finds nothing wrong. A refused answer never ends the drill: the next paste would go to the shell. */
async function askUntil(terminal, say, question, problemOf) {
  for (let left = TRIES; left > 0; left -= 1) {
    const given = await askOnce(terminal, question);
    const problem = problemOf(given);
    if (problem === null) return given;
    say(`${problem}. ${left > 1 ? "Try again, or press Ctrl-C to stop." : ""}`);
  }
  throw new DrillError(`no answer fitted in ${TRIES} tries`);
}

function report(say, { checks, migrated, copies, watch }) {
  const seconds = (waiting) => watch.steps.filter((s) => s.waiting === waiting).reduce((n, s) => n + s.seconds, 0);
  say("\nReport (safe to share: it says nothing of what the copies hold)");
  for (const c of copies) {
    say(`  ${c.component}: copy ${c.set}${(migrated[c.component] ?? []).length > 0 ? `; then migrated: ${migrated[c.component].join(", ")}` : ""}`);
    for (const p of c.passedOver) say(`    newer copy passed over, ${p.set}: ${p.reason}`);
  }
  for (const c of checks) say(`  ${c.ok ? "ok  " : "FAIL"}  ${c.name}${c.ok ? "" : `: ${c.why}`}`);
  const failed = checks.filter((c) => !c.ok).length;
  say(`  the machine's time ${seconds(false).toFixed(1)} s, waiting for a person ${seconds(true).toFixed(1)} s`);
  say(failed === 0 ? `  IT WORKED: all ${checks.length} checks are ok` : `  NOT GOOD: ${failed} of ${checks.length} checks failed`);
}

/** The drill, real or rehearsed, inside its private folder -> the exit code. */
async function drill({ dir, rehearse, terminal, sources, say, watch, onOpened }) {
  const bundles = join(dir, "bundles");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  let settings, bucket, liveHome;
  if (rehearse) {
    const gaps = buildGaps();
    if (gaps.length > 0) throw new DrillError(gaps.join("\n"));
    settings = rehearsalSettings(ENVIRONMENT);
  } else {
    const ready = await watch.step("check this machine", () => sources.preflight(ENVIRONMENT));
    if (ready.gaps.length > 0) throw new DrillError(ready.gaps.join("\n"));
    bucket = ready.bucket;
    settings = { vars: { ...standIns(), ...ready.vars } };
    // Said before the key is asked for: afterwards only the drill's own words are shown.
    settingsFor({ environment: ENVIRONMENT, vars: settings.vars, commit });
  }
  await watch.step("build the six Workers", async () => sources.build(bundles, ENVIRONMENT));
  if (rehearse) ({ bucket, liveHome } = await watch.step("make up a site, publish to it and copy it (rehearsal only)", () => madeUpCopies({ environment: ENVIRONMENT, settings, bundles, dir: join(dir, "source"), commit, declarations: DECLARATIONS })));
  else liveHome = await watch.step("read the live home page, as any visitor does", () => sources.liveHome(settings.vars));
  const copies = await watch.step("fetch the newest copies, still sealed, and check their signatures", () => fetchCopies({ environment: ENVIRONMENT, bucket, vars: settings.vars }));
  if (!rehearse) {
    settings.recoveryKey = await watch.wait("the recovery key", () =>
      askUntil(terminal, say, "Production's Owner recovery key (nothing shows as you paste it), then Enter: ", (key) => recoveryKeyProblem(ENVIRONMENT, key, settings.vars[VERIFYING_KEYS])),
    );
  }
  onOpened();
  const unsigned = signedByKeyProblem(ENVIRONMENT, settings.recoveryKey, copies);
  if (unsigned !== null) throw new DrillError(unsigned);
  const parts = await watch.step("open every part with the recovery key", () => openCopies(copies, settings.recoveryKey));
  if (!rehearse) {
    const given = await watch.wait("the Owner's address", () =>
      askUntil(terminal, say, "The address you sign in to the site with (nothing shows either), then Enter: ", (a) => addressProblem(parts, settings.vars, a.toLowerCase())),
    );
    settings.ownerEmail = given.toLowerCase();
  }
  const { site, checks: asked, migrated } = await restoreSite({ environment: ENVIRONMENT, parts, vars: settings.vars, ownerEmail: settings.ownerEmail, bundles, dir: join(dir, "scratch"), commit, liveHome, watch });
  try {
    const checks = [...copyChecks(copies, settings.vars), ...asked];
    report(say, { checks, migrated, copies, watch });
    if (!rehearse) {
      say(`\nThe scratch site is at ${site.url}, for this machine alone.`);
      await askOnce(terminal, "Look around, then press Enter to delete it: ");
    }
    return checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await site.stop();
  }
}

/** The whole command -> its exit code. */
export async function runCommand(args, { terminal, sources = REAL, say = (line) => console.log(line) }) {
  let opened = false;
  let folder = null;
  const watch = stopwatch(say);
  // Whatever ends the run, nothing it opened stays behind.
  process.on("exit", () => {
    if (folder === null) return;
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    say("\nDeleted: the scratch site and everything that was opened.");
  });
  const stop = () => process.exit(130);
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "disconnect"]) process.on(s, stop);
  const unexpected = () => `something unexpected failed at "${watch.current() ?? "a point between two steps"}" (its own message isn't shown, because it could quote a copy)`;
  // An error thrown outside the calls below, by the drill or by a package.
  for (const s of ["uncaughtException", "unhandledRejection"]) {
    process.on(s, () => {
      console.error(`Stopped: ${unexpected()}`);
      process.exit(2);
    });
  }
  try {
    if (args.length > 1 || args.some((a) => !["--rehearse", "--check", "--try-paste"].includes(a))) throw new DrillError("usage: restore-drill.mjs [--rehearse | --check | --try-paste]");
    if (args[0] === "--check") {
      const { gaps } = await sources.preflight(ENVIRONMENT);
      for (const g of gaps) say(`missing: ${g}`);
      if (gaps.length === 0) say("ready: this machine can run the drill");
      return gaps.length === 0 ? 0 : 1;
    }
    const rehearse = args[0] === "--rehearse";
    if (!rehearse && terminal === null) throw new DrillError("run this in a terminal of your own: the recovery key must not come from a file or an agent");
    if (args[0] === "--try-paste") {
      say("Paste some made-up text a few times, now and at the question. None of it may show. Never use a real key here.");
      await new Promise((r) => setTimeout(r, 5000));
      const got = await askOnce(terminal, "Paste the made-up text, then Enter: ");
      say(`${got.length} characters came. If you saw none of them above, this terminal hides what is pasted.`);
      return 0;
    }
    folder = mkdtempSync(join(tmpdir(), "polyphony-drill-"));
    chmodSync(folder, 0o700);
    terminal?.folder(folder);
    // Miniflare keeps files of its own in the temporary folder too.
    process.env.TMPDIR = folder;
    return await drill({ dir: folder, rehearse, terminal, sources, say, watch, onOpened: () => (opened = true) });
  } catch (e) {
    // Anyone else's error could quote what was opened.
    const ours = !opened || e instanceof DrillError || e instanceof BackupError;
    console.error(`Stopped: ${ours ? e.message : unexpected()}`);
    return 2;
  }
}
