#!/usr/bin/env node
// Keeps the Owner's words on production's home page (OVT-0011 PR 7, FU-799).
// This version of Overture reads them only from the home Page in Fugue
// (D-383). One that is still live may take them from the site config, so this
// release would be the moment they vanish: it is refused unless `/` already
// comes from the Page. Read only. production-plan asks before the Owner does
// anything, and production again before any apply.
//
// First, what is live. No Overture, or one whose source at the live commit no
// longer reads the words from config, has nothing to lose, so the release
// goes on without asking `/`: a deploy that repairs Overture must not be
// refused because Overture is down. Until such a version is live, a paused or
// broken `/` does refuse, and reverting PR 7 is the way out (home-page.md).
//
// Usage: home-words.mjs (host from POLYPHONY_PRODUCTION_HOST; the token and
// account as deploy_root gives them)
// Exit 0 when the release may go on, 1 when not, 2 on bad arguments.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { workerName } from "../../../../edge/packages/testkit/src/environments.ts";
import { RETIRED_SITE_MEMBERS, gitEnv } from "../../environments/lib/overture.mjs";
import { cfApi } from "./cf-api.mjs";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
const SOURCE = "polyphony-home-source";
/** A gateway that was asleep answers without the Page once, so `/` is asked more than once. */
export const ASKS = 4;
export const PAUSE_MS = 5_000;
const ANSWER_WITHIN_MS = 10_000;
const CLOCK = { sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };

const CONFIG_SOURCE = "edge/workers/overture/src/domain/config.ts";
/** The words' vars, as Overture read them until PR 7. */
const OLD_WORDS = new RegExp(`\\b(?:${Object.values(RETIRED_SITE_MEMBERS).join("|")})\\b`);

/** Whether Overture at a commit takes the words from its config: null when the commit can't be read here. */
export function readsOldWords(commit, repo = REPO) {
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) return null;
  try {
    return OLD_WORDS.test(execFileSync("git", ["-C", repo, "show", `${commit}:${CONFIG_SOURCE}`], { encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}

/** What one answer of `/` says: { ok } to go on, or { why } not to, with `again` when a later answer may be better. */
export function readAnswer({ status, source }) {
  if (status !== 200) return { again: true, why: status === null ? "/ didn't answer" : `/ answered ${status}` };
  if (source === "page") return { ok: "/ comes from the home Page" };
  if (source === "none") return { ok: "the live Overture already takes its words only from the home Page" };
  if (source === "config") return { again: true, why: "/ still shows the site config's words: no home Page is published on production, or it couldn't be read, or Lockdown is on" };
  return { why: `/ came without the ${SOURCE} header: production runs an Overture from before Fugue Pages, or PAGES is off there` };
}

async function askHome(host, fetchImpl) {
  try {
    const res = await fetchImpl(`https://${host}/`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    await res.body?.cancel();
    return { status: res.status, source: res.headers.get(SOURCE) };
  } catch {
    return { status: null, source: null };
  }
}

/** { ok } with what was seen, or { why } not to release. `liveTag` gives the live commit, "" when unknown, null with no Worker. */
export async function homeWords({ host, liveTag, readsWords = readsOldWords, fetchImpl = globalThis.fetch, sleep = CLOCK.sleep }) {
  if (typeof host !== "string" || !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return { why: "POLYPHONY_PRODUCTION_HOST is not a lower-case DNS name" };
  // An unreadable answer isn't "no Worker": `/` then decides.
  const live = await liveTag().catch(() => "");
  if (live === null) return { ok: "no Overture is live, so there are no words to lose" };
  if (readsWords(live) === false) return { ok: "the live Overture already takes its words only from the home Page" };
  for (let n = 1; ; n++) {
    const seen = readAnswer(await askHome(host, fetchImpl));
    if (seen.ok !== undefined || seen.again !== true || n === ASKS) return seen.ok !== undefined ? { ok: seen.ok } : { why: seen.why };
    await sleep(PAUSE_MS);
  }
}

if (import.meta.main) {
  if (process.argv.length > 2) {
    console.error("usage: home-words.mjs");
    process.exit(2);
  }
  const worker = workerName("overture", "production");
  const { CLOUDFLARE_API_TOKEN: token, TF_VAR_account_id: accountId, POLYPHONY_PRODUCTION_HOST: host } = process.env;
  const r = await homeWords({ host, liveTag: async () => cfApi({ token, accountId }).liveTag(worker.value) });
  if (r.why !== undefined) {
    console.error(`home-words: refused: ${r.why}. This release takes the home page's words only from the home Page, so / would lose them (OVT-0011). Publish the home Page on production first (development/runbooks/home-page.md), then re-run the deploy workflow. In an incident, leave Lockdown on and revert OVT-0011's PR 7 on main instead, with the fix if there is one: this check goes with it.`);
    process.exit(1);
  }
  console.log(`home-words: ${r.ok}`);
}
