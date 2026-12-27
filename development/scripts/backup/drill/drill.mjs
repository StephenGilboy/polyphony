// The restore drill: the newest copies that can be restored, opened, put into
// a scratch site on this machine, and that site asked the questions a visitor
// would. Nothing it reports says what a copy holds.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseVerifiers } from "../../../../edge/packages/backup/src/index.ts";
import { ownerSubjectProblem } from "../../deploy/lib/subject.mjs";
import { COMPONENTS } from "../lib/copies.mjs";
import { VERIFYING_KEYS, isIdentity, parseVerifyingKeys, publicHalves, signingRootOf } from "../lib/recovery-keys.mjs";
import { fetchCopy, migrate, openCopy, restoreStore } from "./restore.mjs";
import { secretsFor, startSite } from "./site.mjs";

const DECLARATIONS = Object.fromEntries(await Promise.all(COMPONENTS.map(async ({ component }) => [component, (await import(`../../../../edge/workers/${component}/src/shell/backup.ts`)).backup])));
export const DESCRIBED = Object.values(DECLARATIONS);

/** Times each step. Waiting for a person is its own kind, so it never counts as the restore's time. */
export function stopwatch(say = () => {}, clock = () => performance.now()) {
  const steps = [];
  const timed = (waiting) => async (name, fn) => {
    const from = clock();
    const value = await fn();
    const seconds = (clock() - from) / 1000;
    steps.push({ name, seconds, waiting });
    say(`${waiting ? "waited" : "ok"}  ${seconds.toFixed(1).padStart(6)} s  ${name}`);
    return value;
  };
  return { step: timed(false), wait: timed(true), steps };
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
  if (liveHome !== null) await check("the home page's words are the live page's", async () => {
      const words = wordsOf(liveHome);
      return words !== "" && wordsOf((await site.get("/")).text) === words ? null : "they differ";
    });
  return checks;
}

/**
 * Restores `copies` into a scratch site under `dir` and asks it. The caller
 * stops the site. -> { site, checks, migrated }.
 */
export async function restoreSite({ environment, copies, vars, recoveryKey, ownerEmail, bundles, dir, commit, port, liveHome, watch, log }) {
  const now = Math.floor(Date.now() / 1000);
  const parts = await watch.step("open every part with the recovery key", async () => Object.fromEntries(await Promise.all(copies.map(async (c) => [c.component, await openCopy(c, recoveryKey)]))));
  const restored = Object.fromEntries(Object.entries(parts).map(([c, ps]) => [c, ps.find((p) => p.kind === "secrets")?.values ?? {}]));
  const subjectPepper = restored.fermata.SUBJECT_PEPPER;
  const mismatch = ownerSubjectProblem({ pepper: subjectPepper, email: ownerEmail, subjectId: vars.POLYPHONY_OWNER_SUBJECT_ID });
  if (mismatch) throw new Error("the Owner's address doesn't fit the restored Fermata: it must be the one the site signs its Owner in with");
  const secrets = secretsFor({ environment, vars, restored, ownerEmail, subjectPepper, signingRoot: signingRootOf(environment, recoveryKey) });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const site = await watch.step("start the site on empty stores", () => startSite({ environment, bundles, dir: join(dir, "stores"), vars, secrets, commit, port, log }));
  try {
    const migrated = {};
    for (const { component, stores } of DESCRIBED) {
      await watch.step(`restore ${component} and compare it with its copy`, async () => {
        for (const declared of stores) {
          const part = parts[component].find((p) => p.store === declared.store);
          // A store left out as too large is named in the copy's own index, and in the report.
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
