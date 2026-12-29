// The live check runner (OPS-0003). Discovers development/live/<component>/
// index.mjs (each exports `scenarios`; lib/ and hook/ are not components, and
// a folder without index.mjs contributes nothing), refuses a malformed record
// or a duplicate id, selects by an explicit selector within the run's
// environment, and runs the selection one at a time under a whole-suite
// deadline. Per scenario: targets() empty reports "none deployed" before
// needs are looked at; an unmet need fails, never skips; a thrown error
// fails, reported by fixed words only.
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LiveCheckError, NEEDS, componentOf, scenarioProblems } from "./scenario.mjs";

export const LIVE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOT_COMPONENTS = new Set(["lib", "hook"]);
/** How long a whole run may take (a code constant, not a product limit). */
export const SUITE_DEADLINE_MS = 5 * 60_000;

/** Every scenario of every component folder under liveDir. */
export async function discover(liveDir = LIVE_DIR) {
  const out = [];
  const ids = new Set();
  const folders = readdirSync(liveDir)
    .filter((f) => !NOT_COMPONENTS.has(f) && statSync(join(liveDir, f)).isDirectory() && existsSync(join(liveDir, f, "index.mjs")))
    .sort();
  for (const folder of folders) {
    const mod = await import(pathToFileURL(join(liveDir, folder, "index.mjs")).href);
    if (!Array.isArray(mod.scenarios)) throw new Error(`${folder}/index.mjs must export scenarios, a list`);
    for (const s of mod.scenarios) {
      const p = scenarioProblems(s);
      const id = typeof s?.id === "string" ? s.id : "(no id)";
      if (p.length) throw new Error(`${folder}/index.mjs: scenario ${id}: ${p.join("; ")}`);
      if (componentOf(s.id) !== folder) throw new Error(`${folder}/index.mjs: scenario ${s.id} must be named ${folder}.<name>`);
      if (s.order !== undefined && !ORDERS.includes(s.order)) throw new Error(`${folder}/index.mjs: scenario ${s.id}: order must be one of ${ORDERS.join(", ")}`);
      if (ids.has(s.id)) throw new Error(`duplicate scenario id ${s.id}`);
      ids.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/** component:<name> or without-need:<need>; anything else throws. */
export function parseSelector(text) {
  const m = /^(component|without-need):([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/.exec(String(text));
  if (!m) throw new Error(`unknown selector ${JSON.stringify(String(text))}: expected component:<name> or without-need:<need>`);
  if (m[1] === "without-need" && !NEEDS.includes(m[2])) throw new Error(`unknown selector: no need ${m[2]} (needs: ${NEEDS.join(", ")})`);
  return { kind: m[1], value: m[2] };
}

/**
 * A scenario may say `order: "last"` (FER-0006): it runs after every other
 * selected scenario, so one that trips a rate limit for the run's network
 * can't make a later one fail. Otherwise discovery order.
 */
export const ORDERS = Object.freeze(["last"]);

/** The scenarios a selector picks for an environment: discovery order, then those ordered last, in discovery order. */
export function select(scenarios, selector, env) {
  const picked = scenarios.filter((s) => s.environments.includes(env) && (selector.kind === "component" ? componentOf(s.id) === selector.value : !s.needs.includes(selector.value)));
  return [...picked.filter((s) => s.order !== "last"), ...picked.filter((s) => s.order === "last")];
}

const WHAT = {
  access: "CI's Access pair (CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET) is not available",
  "workers-dev": "the workers.dev subdomain and live version ids (POLYPHONY_WORKERS_DEV_SUBDOMAIN, POLYPHONY_PREVIEW_VERSIONS) are not available",
  "production-host": "production's host (POLYPHONY_PRODUCTION_HOST) is not set",
};

const fixedWords = (e) => (e instanceof LiveCheckError ? e.message : `the request failed (${e?.name === "TimeoutError" ? "timed out" : "no answer"})`);

/**
 * Runs the selection, one at a time. ctx.has(need) says whether a need is
 * met; ctx.host is the environment's host (null: not configured).
 * Returns one { id, title, ok, detail } per scenario, with final: true on a failure that says so.
 */
export async function runScenarios(scenarios, ctx, { deadlineMs = SUITE_DEADLINE_MS, now = () => Date.now() } = {}) {
  const end = now() + deadlineMs;
  const results = [];
  // Once a scenario has been cut off at the deadline, the suite's time is up, whatever the clock
  // reads next: a timer can fire a millisecond before Date.now() reaches `end`.
  let cutOff = false;
  for (const s of scenarios) {
    const r = (ok, detail, final = false) => results.push({ id: s.id, title: s.title, ok, detail, ...(final ? { final } : {}) });
    if (cutOff || now() >= end) {
      r(false, "not run: the suite's deadline passed");
      continue;
    }
    try {
      if (s.targets) {
        const t = await s.targets(ctx);
        if (Array.isArray(t) && t.length === 0) {
          r(true, "none deployed");
          continue;
        }
      }
      const missing = s.needs.filter((n) => !ctx.has(n));
      if (missing.length) {
        r(false, missing.map((n) => `needs ${n}: ${WHAT[n]}`).join("; "));
        continue;
      }
      if (!ctx.host) {
        r(false, `no host: POLYPHONY_${ctx.env.toUpperCase()}_HOST is not set`);
        continue;
      }
      let timer;
      const late = new Promise((done) => {
        timer = setTimeout(() => done({ late: true }), Math.max(0, end - now()));
      });
      const out = await Promise.race([Promise.resolve(s.run(ctx)), late]).finally(() => clearTimeout(timer));
      if (out?.late) {
        cutOff = true;
        r(false, "the suite's deadline passed");
      }
      else r(out?.ok === true, typeof out?.detail === "string" ? out.detail : "no detail", out?.ok !== true && out?.final === true);
    } catch (e) {
      r(false, fixedWords(e));
    }
  }
  return results;
}
