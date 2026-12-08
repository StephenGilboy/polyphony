#!/usr/bin/env node
// The live-check hook's minimal probe (INFRA-0004). OPS-0003 replaces it with
// the live check suite; until then:
//   staging:    every path in D-44's route table, on the staging host, is
//               refused by Access without CI's service token (401, 403, or a
//               redirect to the Access team domain) and is not refused by
//               Access with it.
//   production: each Worker production gets (not the staging-only ones,
//               FU-330) answers below 500 on its routes without any

//   production: each deployed Worker's routes answer below 500 without any
//               credential, and its workers.dev host doesn't answer; with no
//               Workers it does nothing and says so.
// Never prints a header value or the token.
// Usage: probe.mjs <staging|production>
// Environment: POLYPHONY_STAGING_HOST, CF_ACCESS_CLIENT_ID and
// CF_ACCESS_CLIENT_SECRET (staging); POLYPHONY_PRODUCTION_HOST and, when
// there are Workers, POLYPHONY_WORKERS_DEV_SUBDOMAIN (production).
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTE_TABLE, workerName } from "../../../edge/packages/testkit/src/environments.ts";
import { repoComponentsFor } from "../../scripts/deploy/lib/workers.mjs";

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTE_TABLE, workerName } from "../../../edge/packages/testkit/src/environments.ts";
import { listComponents } from "../../scripts/deploy/lib/workers.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ACCESS_LOGIN = /(^|\.)cloudflareaccess\.com$/;

export function accessRefused(res) {
  if (res.status === 401 || res.status === 403) return true;
  if (res.status >= 300 && res.status < 400) {
    try {
      return ACCESS_LOGIN.test(new URL(res.headers.get("location") ?? "").hostname);
    } catch {
      return false;
    }
  }
  return false;
}

export function probePaths() {
  return [...new Set(Object.values(ROUTE_TABLE).flatMap((rows) => rows.map((r) => r.path)))];
}

const get = (fetchImpl, url, headers = {}) => fetchImpl(url, { method: "GET", headers, redirect: "manual" });

export async function runStaging({ host, clientId, clientSecret, fetch: fetchImpl = globalThis.fetch }) {
  const lines = [];
  let ok = true;
  if (!host || !clientId || !clientSecret) return { ok: false, lines: ["FAIL: needs POLYPHONY_STAGING_HOST and CI's Access pair (CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET)"] };
  for (const path of probePaths()) {
    const url = `https://${host}${path}`;
    let pathOk = true;
    const bare = await get(fetchImpl, url);
    if (!accessRefused(bare)) {
      pathOk = false;
      lines.push(`FAIL: ${path} answered ${bare.status} without the CI token (Access should refuse it)`);
    }
    const withToken = await get(fetchImpl, url, { "CF-Access-Client-Id": clientId, "CF-Access-Client-Secret": clientSecret });
    if (accessRefused(withToken)) {
      pathOk = false;
      lines.push(`FAIL: Access refused the CI token on ${path} (${withToken.status})`);
    }
    if (pathOk) lines.push(`ok: ${path}: refused without the CI token, through Access with it`);
    ok &&= pathOk;
  }
  return { ok, lines };
}

export async function runProduction({ host, components, workersDev, fetch: fetchImpl = globalThis.fetch }) {
  if (components.length === 0) return { ok: true, lines: ["production: no Workers: nothing to smoke-check"] };
  const lines = [];
  let ok = true;
  if (!host) return { ok: false, lines: ["FAIL: needs POLYPHONY_PRODUCTION_HOST"] };
  for (const c of components) {
    for (const r of ROUTE_TABLE[c] ?? []) {
      const res = await get(fetchImpl, `https://${host}${r.path}`);
      if (res.status >= 500) {
        ok = false;
        lines.push(`FAIL: ${c}: ${r.path} answered ${res.status}`);
      } else lines.push(`ok: ${c}: ${r.path} answered ${res.status}`);
    }
    if (workersDev) {
      const name = workerName(c, "production");
      let answered = false;
      try {
        const res = await get(fetchImpl, `https://${name.value}.${workersDev}.workers.dev/`);
        answered = res.status < 400;
      } catch {
        answered = false;
      }
      if (answered) {
        ok = false;
        lines.push(`FAIL: ${c}: workers.dev answers for ${name.value} (D-44: the routed host is the only way in)`);
      } else lines.push(`ok: ${c}: its workers.dev host doesn't answer`);
    }
  }
  return { ok, lines };
}

async function main(env) {
  let r;
  if (env === "staging") {
    r = await runStaging({ host: process.env.POLYPHONY_STAGING_HOST, clientId: process.env.CF_ACCESS_CLIENT_ID, clientSecret: process.env.CF_ACCESS_CLIENT_SECRET });
  } else if (env === "production") {
    r = await runProduction({ host: process.env.POLYPHONY_PRODUCTION_HOST, components: repoComponentsFor(REPO, "production").components, workersDev: process.env.POLYPHONY_WORKERS_DEV_SUBDOMAIN });

    r = await runProduction({ host: process.env.POLYPHONY_PRODUCTION_HOST, components: listComponents(join(REPO, "edge/workers")), workersDev: process.env.POLYPHONY_WORKERS_DEV_SUBDOMAIN });
  } else {
    console.error("usage: probe.mjs <staging|production>");
    return 2;
  }
  for (const l of r.lines) console.log(`live-check: ${l}`);
  console.log(`live-check: ${env}: ${r.ok ? "passed" : "FAILED"} (minimal probe; OPS-0003 adds the live check suite)`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exit(await main(process.argv[2]));
  } catch (e) {
    console.error(`live-check: ${e.message}`);
    process.exit(1);
  }
}
