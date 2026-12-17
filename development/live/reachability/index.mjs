// What answers where (B19; INFRA-0004, INFRA-0005, D-18, D-44):
//   bypass-hosts      each of the environment's Workers: its workers.dev host
//                     and its live version's preview URL don't answer (below
//                     400, or any status with a Worker's JSON reason). Aliased preview URLs can't be listed; the
//                     committed preview_urls: false covers them (the
//                     environments check). Needs the subdomain and the live
//                     version ids, which only a job holding an API token can
//                     read (the staging job, production). An account with no
//                     workers.dev subdomain has nothing to probe.
//   production-routes on production: each production Worker's production
//                     routes answer below 500, and a staging-only or held Worker never
//                     answers there (no Worker's refusal body on its routes;
//                     a host that doesn't answer at all counts as not
//                     answering, FU-680).
// Never sends CI's Access pair (http.mjs refuses it off the staging host).
import { ROUTE_TABLE, workerName } from "../../../edge/packages/testkit/src/environments.ts";
import { workerReason } from "../lib/http.mjs";
import { LiveCheckError } from "../lib/scenario.mjs";

const routed = (c) => (ROUTE_TABLE[c] ?? []).length > 0;

async function answers(ctx, url) {
  try {
    const res = await ctx.http.request(url);
    // A Worker's own JSON refusal (Cadence's 404 {"error":"not_found"} at /)
    // means the Worker is reachable there, whatever the status.
    return res.status < 400 || workerReason(res) !== null ? res.status : null;
  } catch {
    return null; // no answer at all: not reachable
  }
}

export const scenarios = [
  {
    id: "reachability.bypass-hosts",
    title: "Given the environment's Workers, when their workers.dev host or live preview URL is requested, then neither answers",
    boundary: "B19",
    environments: ["staging", "production"],
    needs: ["workers-dev"],
    targets: (ctx) => ctx.components.deployed,
    async run(ctx) {
      const { subdomain, versions } = ctx.workersDev;
      if (subdomain === null) return { ok: true, detail: `${ctx.components.deployed.join(", ")}: no workers.dev subdomain on the account: nothing to probe` };
      const bad = [];
      for (const c of ctx.components.deployed) {
        const name = workerName(c, ctx.env);
        if (!name.ok) {
          bad.push(`${c}: not a Worker name`);
          continue;
        }
        const s = await answers(ctx, `https://${name.value}.${subdomain}.workers.dev/`);
        if (s !== null) bad.push(`${c}: its workers.dev host answers (${s})`);
        const ids = versions[name.value] ?? [];
        if (ids.length === 0) bad.push(`${c}: no live version id to probe its preview URL`);
        for (const id of ids) {
          const p = await answers(ctx, `https://${id.slice(0, 8)}-${name.value}.${subdomain}.workers.dev/`);
          if (p !== null) bad.push(`${c}: its live preview URL answers (${p})`);
        }
      }
      return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: `${ctx.components.deployed.join(", ")}: no workers.dev host or preview URL answers` };
    },
  },
  {
    id: "reachability.production-routes",
    title: "Given production, when each route is requested without credentials, then production's Workers answer below 500 and no staging-only or held Worker answers",
    boundary: "B19",
    environments: ["production"],
    needs: [],
    targets: (ctx) => [...ctx.components.deployed, ...ctx.components.stagingOnly, ...ctx.components.held].filter(routed),
    async run(ctx) {
      const bad = [];
      const good = [];
      // No answer at all (no DNS record for the host yet, no connection) is
      // a failure for a deployed Worker, and exactly right for one that
      // isn't deployed there (FU-680: the first production run, with no
      // Worker and no record, failed here).
      const reach = async (path) => {
        try {
          return await ctx.http.request(ctx.url(path));
        } catch (e) {
          if (e instanceof LiveCheckError) throw e; // a refusal of http.mjs's own rules is never "no answer"
          return null;
        }
      };
      // A deployed Worker's rows for this environment only (Overture's chat, connect and discovery rows are staging's: CAD-0005, D-369).
      const here = (r) => !Array.isArray(r.environments) || r.environments.includes(ctx.env);
      for (const c of ctx.components.deployed.filter(routed)) {
        for (const r of ROUTE_TABLE[c].filter(here)) {
          const res = await reach(r.path);
          if (res === null) bad.push(`${c}: ${r.path} didn't answer`);
          else if (res.status >= 500) bad.push(`${c}: ${r.path} answered ${res.status}`);
          else good.push(`${c}: ${r.path} answered ${res.status}`);
        }
      }
      for (const c of [...ctx.components.stagingOnly, ...ctx.components.held].filter(routed)) {
        for (const r of ROUTE_TABLE[c]) {
          const res = await reach(r.path);
          if (res !== null && workerReason(res) !== null) bad.push(`${c}: ${r.path} answered ${res.status} with a Worker's refusal body, but ${c} isn't deployed to production`);
          else good.push(`${c}: not answering on ${r.path}${res === null ? " (no answer from the host)" : ""}`);
        }
      }
      return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: good.join("; ") };
    },
  },
];
