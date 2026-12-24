// The Owner's Motif switch, after motif-switch.sh has checked the arguments
// (CAD-0008 PR 4, D-433). Run from an empty directory:
//
//   node motif-switch.mjs <edge folder> status|disable|enable <env> [motif]
//
// 1. Finds the one Cloudflare account of this login that has <env>'s Cadence,
//    read-only. Nothing is uploaded until exactly one is found.
// 2. Opens a remote service binding to Cadence's OwnerSwitch with the repo's
//    pinned Wrangler and calls one method, once.
// 3. Prints what Cadence read back, then closes. Each run ends in one of four
//    ways: done (0), already so (0), refused with nothing changed (1), or the
//    state is not known (1). It never retries.
//
// Wrangler's own output is captured and never printed: it holds account ids,
// account names and the login's email address.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [edgeArg, action, env, motif] = process.argv.slice(2);
const edge = resolve(edgeArg);
const CADENCE = `polyphony-cadence-${env}`;
const LIMIT_MS = Number(process.env.MOTIF_SWITCH_LIMIT_MS) || 60_000;
const CLOSE_MS = Math.min(LIMIT_MS, 10_000);
const RUN_STATUS = `run: motif-switch.sh status ${env}`;

const say = (line) => console.log(`motif-switch: ${line}`);
// An ending is what a run says last, and its exit code.
const ending = (code, ...lines) => ({ code, lines });
const refusal = (...lines) => ending(1, ...lines, "Nothing was changed.");
const notKnown = (why) => ending(1, `${why}, so the state is not known.`, `Don't assume it worked or that it didn't; ${RUN_STATUS}`);
const tell = ({ lines }) => lines.forEach(say);
const end = (e) => {
  tell(e);
  process.exit(e.code);
};
const refuse = (...lines) => end(refusal(...lines));

// ---------------------------------------------------------------- the account

// No telemetry, no log file, no Wrangler environment of the shell's own.
Object.assign(process.env, { WRANGLER_SEND_METRICS: "false", WRANGLER_WRITE_LOGS: "false", WRANGLER_LOG: "none" });
delete process.env.CLOUDFLARE_ENV;

const require = createRequire(join(edge, "package.json"));
const pinned = JSON.parse(readFileSync(join(edge, "package.json"), "utf8")).devDependencies.wrangler;
let installed;
try {
  installed = require("wrangler/package.json").version;
} catch {
  // Said below, with the other things that are missing.
}
if (installed !== pinned) {
  refuse(`${installed === undefined ? "Wrangler isn't installed" : `Wrangler ${installed} is installed, not the pinned ${pinned}`}: run pnpm install in edge/.`, "The Cloudflare login and account can't be checked before that.");
}

// A config of the command's own, with no account in it. Without one, Wrangler
// takes a config from any folder above this one, and an account named there
// wins over CLOUDFLARE_ACCOUNT_ID: every lookup would ask about that account.
const lookupConfig = join(process.cwd(), "lookup.json");
writeFileSync(lookupConfig, "{}");

/** Runs one read-only Wrangler command. Its output is captured, never printed. */
const wrangler = (args, extra) =>
  new Promise((done) => {
    execFile(join(edge, "node_modules/.bin/wrangler"), [...args, "--config", lookupConfig], { env: { ...process.env, ...extra }, timeout: LIMIT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => done({ ok: error === null, stdout, stderr }));
  });

/** The accounts to ask: the one given by hand, or every one the login lists. */
async function accountIds() {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return [process.env.CLOUDFLARE_ACCOUNT_ID];
  const who = await wrangler(["whoami", "--json"], {});
  try {
    const ids = JSON.parse(who.stdout).accounts.map((a) => a.id);
    if (who.ok && ids.every((id) => typeof id === "string" && id !== "")) return ids;
  } catch {
    // Not logged in, or Wrangler couldn't ask. It doesn't say which.
  }
  return refuse("Wrangler found no working Cloudflare login here.", "Check your connection first: without one it looks the same. Then sign in with: edge/node_modules/.bin/wrangler login");
}

/**
 * "yes", "no" or "unasked". A missing Worker, a refused login and a server
 * error all exit 1. Only code 10007 means the account has no such Worker, and
 * Wrangler writes it only with its errors on, so they are on for this command.
 */
async function hasCadence(account) {
  const r = await wrangler(["deployments", "list", "--name", CADENCE, "--json"], { CLOUDFLARE_ACCOUNT_ID: account, WRANGLER_LOG: "error" });
  if (r.ok) return "yes";
  return /\[code: 10007\]/.test(r.stderr) ? "no" : "unasked";
}

async function theAccount() {
  const byHand = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID);
  const ids = await accountIds();
  const answers = [];
  // One at a time: two runs at once could both renew the login's token.
  for (const id of ids) answers.push([id, await hasCadence(id)]);
  const count = (a) => answers.filter(([, x]) => x === a).length;
  const narrow = "To go on with one account, set CLOUDFLARE_ACCOUNT_ID to the one that runs Polyphony.";
  if (count("unasked") > 0) {
    refuse(byHand ? "The account in CLOUDFLARE_ACCOUNT_ID couldn't be asked whether it has this Cadence." : `${count("unasked")} of this login's ${ids.length} accounts couldn't be asked whether they have ${env}'s Cadence.`, byHand ? "Check that it is the right one, and that this login can read its Workers." : narrow);
  }
  if (count("yes") === 0) refuse(byHand ? `The account in CLOUDFLARE_ACCOUNT_ID doesn't have ${env}'s Cadence. Unset it to let the command look.` : `None of this login's accounts has ${env}'s Cadence. Sign in with the login that runs Polyphony.`);
  if (count("yes") > 1) refuse(`${count("yes")} of this login's accounts have ${env}'s Cadence.`, narrow);
  return answers.find(([, x]) => x === "yes")[0];
}

// ----------------------------------------------------------------- the ending

/** The ending for Cadence's answer. One it can't use is never read as success. */
function endingOf(got, fault) {
  let usable;
  if (got?.ok === false) usable = refused(got.reason);
  if (got?.ok === true) usable = action === "status" ? status(got.status) : switched(got);
  if (usable) return usable;
  if (action === "status") return ending(1, `Cadence gave no answer this command can use${fault === undefined ? "" : ` (${fault})`}. Which Motifs are up is not known.`);
  return notKnown(fault === undefined ? "Cadence gave no answer this command can use" : fault[0].toUpperCase() + fault.slice(1));
}

/** Cadence's refusals. Any reason not listed here falls through to "not known". */
function refused(reason) {
  if (reason === "unknown_motif") return refusal(`${env}'s Cadence has no Motif called ${motif}. To see the names, ${RUN_STATUS}`);
  if (reason === "refused") return refusal("Cadence refused the change: it couldn't be applied to the registry it holds.");
  if (reason === "policy_unusable") return refusal("Cadence refused: its Health policy setting can't be used. Every call is refused while that lasts.");
  if (reason === "registry_unavailable") return refusal("Cadence couldn't read its Motif registry.");
}

const isWord = (v) => typeof v === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(v);
const isTime = (v) => typeof v === "string" && /^[0-9T:.-]{1,32}Z$/.test(v);
const isSeconds = (v) => Number.isSafeInteger(v) && v > 0;

function status(s) {
  if (!Array.isArray(s?.motifs) || !s.motifs.every((m) => isWord(m?.motif) && isWord(m.state) && isTime(m.last_change_at) && isWord(m.detail?.reason))) return;
  if (s.motifs.length === 0) return ending(0, `No Motif has reported on ${env} yet. Each one appears after its first probe.`);
  return ending(0, `${env}'s Motifs:`, ...s.motifs.map((m) => `  ${m.motif}: ${m.state} since ${m.last_change_at} (${m.detail.reason})`));
}

function switched(got) {
  if (got.motif !== motif || !isWord(got.state) || typeof got.changed !== "boolean" || !isSeconds(got.fresh_secs) || !isSeconds(got.max_age_secs)) return;
  const off = got.state === "Disabled";
  if (off !== (action === "disable")) return notKnown(`Cadence took it, but then read ${motif} back as ${got.state}: something else changed it at the same time`);
  if (action === "disable") {
    return ending(
      0,
      got.changed ? `Done: ${motif} on ${env} now reads Disabled.` : `Already so: ${motif} on ${env} was Disabled, and still is.`,
      `Calls to it normally stop within ${got.fresh_secs} seconds of the change, and at worst within ${got.max_age_secs} seconds, where a part of Cadence can't read the registry again.`,
      "A write that was already running may still finish, for about 30 seconds more.",
    );
  }
  return ending(
    0,
    got.changed ? `Done: ${motif} on ${env} is no longer Disabled. It now reads ${got.state}.` : `Already so: ${motif} on ${env} wasn't Disabled. It reads ${got.state}.`,
    ...(got.changed ? [`It takes calls again after the next probe that Cadence accepts. Probes run once a minute; to check, ${RUN_STATUS}`] : []),
  );
}

// ------------------------------------------------------------------- the call

class Late extends Error {}
const within = (promise, ms) => {
  let timer;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => no(new Late()), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};
const why = (e) => (e instanceof Late ? `no answer came back in ${LIMIT_MS / 1000} seconds` : "the connection failed");

/** Cadence's answer as an object, or undefined if it isn't one. */
function parsed(text) {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === "object" ? v : undefined;
  } catch {
    return undefined;
  }
}

say(`looking for the account that has ${env}'s Cadence`);
const account = await theAccount();
// Wrangler uploads its proxy Worker as a preview under this config's name, so
// the name is random and never a real Worker's.
const configPath = join(process.cwd(), "wrangler.json");
writeFileSync(
  configPath,
  JSON.stringify({
    name: `motif-switch-${randomBytes(8).toString("hex")}`,
    account_id: account,
    compatibility_date: "2026-12-01",
    workers_dev: false,
    preview_urls: false,
    services: [{ binding: "CADENCE", service: CADENCE, entrypoint: "OwnerSwitch", remote: true }],
  }),
);

let sent = false;
let told;
/** Ctrl-C or a fault. Once the ending is on screen, it stands. */
const cutShort = (what) => (told ? process.exit(told.code) : end(sent && action !== "status" ? notKnown(`${what} before an answer came back`) : refusal(`${what}.`)));
process.on("SIGINT", () => cutShort("Stopped"));
// A fault nobody caught, Wrangler's own included: its text can hold an account id, so it is dropped.
process.on("uncaughtException", () => cutShort("Something failed"));

say(`connecting to ${env}'s Cadence`);
let proxy;
try {
  proxy = await within(require("wrangler").getPlatformProxy({ configPath, persist: false }), LIMIT_MS);
} catch (e) {
  end(ending(1, `Couldn't connect to Cadence: ${why(e)}.`, `Nothing was sent, so this run changed nothing. The state is not known${action === "status" ? "; try again in a minute." : `; ${RUN_STATUS}`}`));
}
let answer;
let fault;
try {
  sent = true;
  answer = await within(action === "status" ? proxy.env.CADENCE.status() : proxy.env.CADENCE[action](motif), LIMIT_MS);
} catch (e) {
  fault = why(e);
}
told = endingOf(fault === undefined ? parsed(answer) : undefined, fault);
tell(told);
// Closing can take a while, and changes nothing about the answer.
await within(proxy.dispose(), CLOSE_MS).catch(() => say("The connection didn't close cleanly. It ends with this command."));
process.exit(told.code);
