// The restore drill: the newest copies that can be restored, opened, put into
// a scratch site on this machine, and that site asked the questions a visitor
// would. Nothing it reports says what a copy holds.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseVerifiers, setTime } from "../../../../edge/packages/backup/src/index.ts";
import { ownerSubjectProblem } from "../../deploy/lib/subject.mjs";
import { COMPONENTS, DECLARATIONS, STALE_SECONDS } from "../lib/copies.mjs";
import { RECIPIENTS, VERIFYING_KEYS, isIdentity, parseRecipients, parseVerifyingKeys, publicHalves, signingRootOf } from "../lib/recovery-keys.mjs";
import { fetchCopy, migrate, openCopy, restoreStore } from "./restore.mjs";
import { NOTHING_OUT, secretsFor, startSite } from "./site.mjs";
import { DrillError } from "./terminal.mjs";

/** How far this machine's clock may be behind the one that dated a copy. */
const CLOCK_SECONDS = 5 * 60;

/** Times each step. Waiting for a person is its own kind, so it never counts as the restore's time. */
export function stopwatch(say = () => {}, clock = () => performance.now()) {
  const steps = [];
  let current = null;
  const timed = (waiting) => async (name, fn) => {
    const from = clock();
    current = name;
    const value = await fn();
    current = null;
    const seconds = (clock() - from) / 1000;
    steps.push({ name, seconds, waiting });
    say(`${waiting ? "waited" : "ok"}  ${seconds.toFixed(1).padStart(6)} s  ${name}`);
    return value;
  };
  return { step: timed(false), wait: timed(true), steps, current: () => current };
}

/** What a reader sees of a page, less what differs on every load. */
export const wordsOf = (html) =>
  html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The recovery key's own proof: the public keys the nightly copies are checked with come from it. */
export function recoveryKeyProblem(environment, key, verifyingKeys) {
  if (!isIdentity(key)) return "that isn't a whole recovery key";
  const current = parseVerifyingKeys(verifyingKeys)?.current ?? [];
  const same = publicHalves(environment, signingRootOf(environment, key)).every((k) => current.some((c) => c.component === k.component && c.kid === k.kid && c.x === k.x));
  return same ? null : `that isn't ${environment}'s present recovery key`;
}

/** Fetches the newest copy of every component. It needs no key and opens nothing. */
export async function fetchCopies({ environment, bucket, vars }) {
  const files = await bucket.list();
  const verifiers = await parseVerifiers(vars[VERIFYING_KEYS]);
  return Promise.all(COMPONENTS.map((described) => fetchCopy({ bucket, files, environment, described, verifiers })));
}

/** The copies were judged by the public keys GitHub holds; the recovery key gives the same ones, or something there was changed. */
export function signedByKeyProblem(environment, key, copies) {
  const own = publicHalves(environment, signingRootOf(environment, key));
  const other = copies.filter((c) => !own.some((k) => k.component === c.component && k.kid === c.kid));
  return other.length === 0 ? null : `the copy of ${other.map((c) => c.component).join(", ")} isn't signed with a key that comes from this recovery key`;
}

/** What the copies' own indexes say -> [{ name, ok, why? }]. */
export function copyChecks(copies, vars, now = Math.floor(Date.now() / 1000)) {
  const recipients = (parseRecipients(vars[RECIPIENTS]) ?? []).map((r) => r.id).toSorted();
  const check = (name, why) => ({ name, ok: why === null, ...(why === null ? {} : { why }) });
  return copies.flatMap((c) => {
    const age = now - setTime(c.set);
    return [
      check(`${c.component}'s copy is a recent one`, age > STALE_SECONDS ? `it is ${Math.floor(age / 86400)} days old` : age < -CLOCK_SECONDS ? "it is dated in the future" : null),
      check(`${c.component}'s copy left nothing out`, c.tooLarge.length === 0 ? null : `it left out ${c.tooLarge.join(", ")} as too large, so a restore starts that empty`),
      check(`${c.component}'s copy is sealed to both recovery keys`, recipients.length === 2 && JSON.stringify(c.sealedTo.toSorted()) === JSON.stringify(recipients) ? null : "it is sealed to others"),
    ];
  });
}

/** Opens every copy, and refuses one that lacks a store or a secret its Worker declares -> parts by component. */
export async function openCopies(copies, recoveryKey) {
  const parts = Object.fromEntries(await Promise.all(copies.map(async (c) => [c.component, await openCopy(c, recoveryKey)])));
  for (const { component, stores, secrets } of DECLARATIONS) {
    const { tooLarge } = copies.find((c) => c.component === component);
    const missing = stores.map((s) => s.store).filter((s) => !tooLarge.includes(s) && !parts[component].some((p) => p.store === s));
    if (missing.length > 0) throw new DrillError(`the copy of ${component} lacks ${missing.join(", ")}, and doesn't say that it left it out`);
    const values = secretsIn(parts[component]);
    const absent = secrets.filter((n) => typeof values[n] !== "string" || values[n] === "");
    if (absent.length > 0) throw new DrillError(`the copy of ${component} lacks the secret ${absent.join(", ")}`);
  }
  return parts;
}

const secretsIn = (parts) => parts.find((p) => p.kind === "secrets")?.values ?? {};

/** Fermata refuses to start for any other Owner than the one its Subject pepper was used for. */
export function addressProblem(parts, vars, ownerEmail) {
  const mismatch = ownerSubjectProblem({ pepper: secretsIn(parts.fermata).SUBJECT_PEPPER, email: ownerEmail, subjectId: vars.POLYPHONY_OWNER_SUBJECT_ID });
  return mismatch === null ? null : "that isn't the address the site signs its Owner in with";
}

// What a visitor can ask: the home page's own source, the Profile and the Lessons.
const QUESTIONS = [["the home page's text", "fugue.page", { slot: "home" }], ["the Profile", "tonic.profile", {}], ["the Lessons' Themes", "repertoire.themes", {}]];

/** Asks the scratch site what a visitor would -> [{ name, ok, why? }]. */
export async function askSite(site, { liveHome }) {
  const checks = [];
  const check = async (name, fn) => {
    try {
      const why = await fn();
      checks.push({ name, ok: why === null, ...(why === null ? {} : { why }) });
    } catch {
      checks.push({ name, ok: false, why: "it failed" });
    }
  };
  const status = async (path, want, init) => {
    const r = await site.get(path, init);
    return r.status === want ? null : `it answered ${r.status}`;
  };
  await check("Fermata starts and Lockdown reads as off", async () => ((await site.call("LOCKDOWN", "lockdownState")) === "off" ? null : "Lockdown is on or can't be read"));
  for (const [name, tool, args] of QUESTIONS) {
    await check(`a visitor can read ${name}`, async () => {
      const answer = JSON.parse(await site.call("CHAT", "callTool", tool, JSON.stringify(args), crypto.randomUUID()));
      return Array.isArray(answer.content) && answer.isError !== true ? null : "the Tool refused";
    });
  }
  await check("the home page opens", () => status("/", 200));
  await check("the privacy page opens", () => status("/privacy", 200));
  await check("the MCP address refuses a caller who isn't signed in", () => status("/mcp", 401, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
  await check("Fermata's sign-in metadata is served", () => status("/.well-known/oauth-authorization-server/oauth", 200));
  await check("the home page's words are the live page's", async () => {
    const words = wordsOf(liveHome);
    if (words === "") return "the live page couldn't be read";
    return wordsOf((await site.get("/")).text) === words ? null : "they differ";
  });
  await check("the site can send nothing out", async () => ((await site.reach("https://drill.invalid/")) === NOTHING_OUT ? null : "a request left it"));
  return checks;
}

/**
 * Restores opened `parts` into a scratch site under `dir` and asks it. The
 * caller stops the site. -> { site, checks, migrated }.
 */
export async function restoreSite({ environment, parts, vars, ownerEmail, bundles, dir, commit, port, liveHome, watch, log }) {
  const now = Math.floor(Date.now() / 1000);
  const mismatch = addressProblem(parts, vars, ownerEmail);
  if (mismatch !== null) throw new DrillError(mismatch);
  const secrets = await watch.step("work out the site's secrets", async () => {
    const restored = Object.fromEntries(Object.entries(parts).map(([c, ps]) => [c, secretsIn(ps)]));
    // The scratch Workers make no copies, so they get a signing root of their own.
    return secretsFor({ environment, vars, restored, ownerEmail, subjectPepper: restored.fermata.SUBJECT_PEPPER, signingRoot: randomBytes(32).toString("base64url") });
  });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const site = await watch.step("start the site on empty stores", () => startSite({ environment, bundles, dir: join(dir, "stores"), vars, secrets, commit, port, log }));
  try {
    const migrated = {};
    for (const { component, stores } of DECLARATIONS) {
      await watch.step(`restore ${component} and compare it with its copy`, async () => {
        for (const declared of stores) {
          const part = parts[component].find((p) => p.store === declared.store);
          // Left out as too large, which copyChecks reports: openCopies refuses any other gap.
          if (part === undefined) continue;
          const store = await site.store(component, declared);
          await restoreStore(store, declared, part, now);
          if (declared.kind === "d1") migrated[component] = await migrate(store, component);
        }
      });
    }
    await watch.step("let Cadence find the restored Motifs", () => site.probe());
    const checks = await watch.step("ask the site what a visitor would", () => askSite(site, { liveHome }));
    return { site, checks, migrated };
  } catch (e) {
    await site.stop();
    throw e;
  }
}
