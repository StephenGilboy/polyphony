#!/usr/bin/env node
// The live check suite's entry point (OPS-0003), started by the hook
// (development/live/hook/run.sh) with an allowlisted environment only.
// Usage: main.mjs <staging|production> --select <component:<name>|without-need:<need>>
// Environment: POLYPHONY_STAGING_HOST, POLYPHONY_PRODUCTION_HOST,
// CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET (CI's staging Access pair),
// POLYPHONY_WORKERS_DEV_SUBDOMAIN and POLYPHONY_PREVIEW_VERSIONS (the staging
// job and production only), GITHUB_STEP_SUMMARY.
// Exit 0 when every selected scenario passed, 1 on any failure, 2 on usage.
import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repoComponentsFor } from "../../scripts/deploy/lib/workers.mjs";
import { createHttp } from "./http.mjs";
import { createOutput } from "./report.mjs";
import { LiveCheckError } from "./scenario.mjs";
import { LIVE_DIR, discover as discoverAll, parseSelector, select } from "./runner.mjs";
import { runSettling } from "./settle.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/**
 * How long a run may spend, in all, asking again when no Worker answers (FU-989): a new route was missing on some
 * servers 6 s after a deploy and there on all of them under 4 minutes later. Well inside the suite's deadline.
 * Checks asked again because the old version may have answered (settle.mjs, FU-1073) spend from it too.
 */
export const SETTLE_MS = 120_000;
const SETTLE_EVERY_MS = 3_000;
const CLOCK = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
export const NO_SUBDOMAIN = "-";
const USAGE = "usage: main.mjs <staging|production> --select <component:<name>|without-need:<need>>";

function previewVersions(text) {
  if (typeof text !== "string" || text === "") return null;
  try {
    const v = JSON.parse(text);
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    return Object.values(v).every((ids) => Array.isArray(ids) && ids.every((i) => typeof i === "string")) ? v : null;
  } catch {
    return null;
  }
}

const refuseSecret = () => {
  throw new LiveCheckError("no report to register a secret with");
};

/**
 * Whether this run may send a Sign-in mail (FER-0003 PR 5): the nightly
 * (live-nightly.yml, by the workflow ref Actions sets), or a run outside
 * Actions that asks for it (POLYPHONY_LIVE_SIGN_IN_MAIL=1, an agent's
 * session). Staging allows 3 Sign-in mails per address per hour, and main
 * can deploy several times an hour, so a deploy's run never sends one.
 */
export function mailsSignIn(vars) {
  return /^[^@]+\/\.github\/workflows\/live-nightly\.yml@/.test(vars.GITHUB_WORKFLOW_REF ?? "") || vars.POLYPHONY_LIVE_SIGN_IN_MAIL === "1";
}

/**
 * The kind of run (FER-0006): "nightly" for the nightly workflow (by the
 * workflow ref Actions sets), or a run outside Actions that asks for it with
 * POLYPHONY_LIVE_SIGN_IN_MAIL=1 (an agent's session); "deploy" for every
 * other run. Inside Actions only the nightly's own ref counts, so a deploy's
 * run can't become a nightly by setting a variable. Scenarios that register
 * clients or flood run only on a nightly.
 */
export function runKindOf(vars) {
  if (/^[^@]+\/\.github\/workflows\/live-nightly\.yml@/.test(vars.GITHUB_WORKFLOW_REF ?? "")) return "nightly";
  if ((vars.GITHUB_WORKFLOW_REF ?? "") === "" && vars.POLYPHONY_LIVE_SIGN_IN_MAIL === "1") return "nightly";
  return "deploy";
}

/** The context every scenario gets: never a secret value except through http (the pair) and workersDev (to build its URLs). */
export function buildContext({ env, vars, fetch, components, addSecret = refuseSecret, settle = CLOCK }) {
  const hosts = { staging: vars.POLYPHONY_STAGING_HOST || null, production: vars.POLYPHONY_PRODUCTION_HOST || null };
  const access = vars.CF_ACCESS_CLIENT_ID && vars.CF_ACCESS_CLIENT_SECRET ? { clientId: vars.CF_ACCESS_CLIENT_ID, clientSecret: vars.CF_ACCESS_CLIENT_SECRET } : null;
  const versions = previewVersions(vars.POLYPHONY_PREVIEW_VERSIONS);
  // "-": the account has no workers.dev subdomain (cli.mjs with-workers-dev); subdomain null.
  const sub = vars.POLYPHONY_WORKERS_DEV_SUBDOMAIN;
  const workersDev = sub && versions ? { subdomain: sub === NO_SUBDOMAIN ? null : sub, versions } : null;
  const host = hosts[env];
  const http = createHttp({ fetch, stagingHost: hosts.staging, access, settle: { host, ms: SETTLE_MS, everyMs: SETTLE_EVERY_MS, ...settle } });
  return {
    env,
    host,
    hosts,
    http,
    workersDev,
    components: { deployed: components.components, stagingOnly: components.stagingOnly, held: components.held },
    /** Whether a scenario may send a Sign-in mail on this run (mailsSignIn). */
    signInMail: mailsSignIn(vars),
    /** "nightly" or "deploy" (runKindOf). */
    runKind: runKindOf(vars),
    url: (path) => `https://${host}${path}`,
    /** Registers a value learned during the run (a captured link) with the report's redactor. */
    addSecret,
    has: (need) => (need === "access" ? env === "staging" && access !== null : need === "workers-dev" ? workersDev !== null : need === "production-host" ? hosts.production !== null : false),
  };
}

/**
 * runLive({ argv, vars, fetch, io, components?, liveDir?, discover?, deadlineMs?, settle? }): the exit code.
 * Everything it writes goes through the report's redactor, its top-level error handler included.
 */
export async function runLive({ argv, vars, fetch, io, components, liveDir = LIVE_DIR, discover = discoverAll, deadlineMs, settle }) {
  const out = createOutput({ secrets: [vars.CF_ACCESS_CLIENT_ID, vars.CF_ACCESS_CLIENT_SECRET, vars.POLYPHONY_WORKERS_DEV_SUBDOMAIN], io });
  const [env, flag, selectorText, ...extra] = argv;
  if (!["staging", "production"].includes(env) || flag !== "--select" || !selectorText || extra.length) {
    out.error(USAGE);
    return 2;
  }
  let selector;
  try {
    selector = parseSelector(selectorText);
  } catch (e) {
    out.line(`live-check: FAIL selection ${selectorText}: ${e.message}`);
    return 2;
  }
  try {
    const chosen = select(await discover(liveDir), selector, env);
    if (chosen.length === 0) {
      out.line(`live-check: FAIL selection ${selectorText}: nothing selected`);
      out.summary(`### Live checks: ${env} (\`${selectorText}\`)\n\nFAILED: nothing selected.\n\n`);
      return 1;
    }
    out.selected(env, selectorText, chosen);
    const ctx = buildContext({ env, vars, fetch, components: components ?? repoComponentsFor(REPO, env), addSecret: out.addSecret, settle });
    const clock = { ...CLOCK, ...settle };
    const { results, late, unproven, waitedMs } = await runSettling(chosen, ctx, {
      ...(deadlineMs === undefined ? {} : { deadlineMs }),
      ...clock,
      // One allowance for both waits: what http.mjs spent is gone, and from here on both end at the same time.
      repeatUntil: () => {
        const until = clock.now() + (ctx.runKind === "deploy" ? SETTLE_MS - ctx.http.waited().ms : 0);
        ctx.http.stopWaitingAt(until);
        return until;
      },
      say: (r) => out.line(`live-check: asking again ${r.id}: ${r.detail}`),
    });
    const waited = ctx.http.waited();
    if (waited.requests > 0) {
      // A warning and a summary line, not only a log line: on a passing run it is the only sign of a 522 that went away.
      const text = `waited ${Math.ceil(waited.ms / 1000)} s in all for a Worker to answer ${waited.requests} request${waited.requests === 1 ? "" : "s"}: no route took them at first (522 or 523)`;
      out.line(`live-check: ${text}`);
      out.line(`::warning title=Live checks waited::${text}`);
      out.summary(`${text}\n\n`);
    }
    if (waitedMs > 0) {
      const failing = results.filter((r) => !r.ok).map((r) => r.id);
      const text = `asked again for ${Math.ceil(waitedMs / 1000)} s, in case Cloudflare still served the version before the deploy: ${[late.length ? `${late.join(", ")} failed at first and passed later` : "", failing.length ? `${failing.join(", ")} failed at the end` : "", unproven.length ? `asked only once, so they may have met the old version: ${unproven.join(", ")}` : ""].filter(Boolean).join("; ")}`;
      out.line(`live-check: ${text}`);
      out.line(`::warning title=Live checks asked again::${text}`);
      out.summary(`${text}\n\n`);
    }
    out.results(env, selectorText, results);
    return results.every((r) => r.ok) ? 0 : 1;
  } catch (e) {
    out.line(`live-check: FAIL ${env}: ${e?.message ?? "an unexpected error"}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  const io = {
    stdout: (s) => console.log(s),
    stderr: (s) => console.error(s),
    appendSummary: summaryFile ? (s) => appendFileSync(summaryFile, s) : undefined,
  };
  process.exitCode = await runLive({ argv: process.argv.slice(2), vars: process.env, fetch: globalThis.fetch, io });
}
