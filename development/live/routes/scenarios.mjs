// Live checks from the route table (PLAT-0020 PR 3, B19, D-372): one
// scenario per route-table row per environment, so every route an
// environment serves is requested there, and every route production serves
// is requested on staging first.
//   staging     every row staging serves and every row production serves,
//               through staging's Access (needs: access, withAccess)
//   production  every row production serves, with no credential (needs: [];
//               production.sh selects without-need:access)
// A row is "answered by its Worker" when the answer is below 500 and carries
// a signal the Worker sets: a Worker's JSON reason or X-Content-Type-Options.
// Status alone can't tell: a path no Worker owns answers 522 on staging, and
// production's answer there hasn't been probed. An exact row production
// serves (a page or its twin) must answer 200 on both environments. A prefix
// row is requested at its bare path. A Worker not deployed in the run's
// environment reports "none deployed" (held Workers are held in both, and
// production deploys a subset of staging's Workers: componentsFor).
// Ids are routes.<env>-<component>-<path slug>: the runner's ids have one dot.
// They run last, after the sign-in flows, so their GETs can't spend a limit
// a later flow needs. Detail is paths, status codes and header names only.
import { refusedBy, workerReason } from "../lib/http.mjs";
import { fail, guarded, pass } from "../fermata/scenarios.mjs";

export const ENVIRONMENTS = ["staging", "production"];

/** Whether a row routes in env (a row without environments routes in both). */
export const routesIn = (row, env) => !Array.isArray(row.environments) || row.environments.includes(env);

/** A path's slug: "/" is root; other characters than a-z0-9 become single hyphens. */
export function slugOf(path) {
  const s = path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s === "" ? "root" : s;
}

/** The Worker-set signal on an answer, by name, or null. */
export function workerSignal(res) {
  if (workerReason(res) !== null) return "a Worker's JSON reason";
  if ((res.header("x-content-type-options") ?? "").toLowerCase() === "nosniff") return "X-Content-Type-Options";
  return null;
}

/** What a row must answer: 200 for an exact row production serves, otherwise below 500. */
export const mustBe200 = (row) => row.match === "exact" && routesIn(row, "production");

/** Judges one answer for a row: { ok, detail }. */
export function judge(row, res) {
  const signal = workerSignal(res);
  const at = `${row.path} answered ${res.status}`;
  if (res.status >= 500) return fail(`${at}: no Worker answered`);
  if (signal === null) return fail(`${at} without a Worker's signal (refused by ${refusedBy(res)})`);
  if (mustBe200(row) && res.status !== 200) return fail(`${at}, but production serves this page: it must answer 200`);
  return pass(`${at} (${signal})`);
}

/** The rows a run in env requests: staging's own and production's; production's own. */
export const rowsFor = (table, env, component) => (table[component] ?? []).filter((r) => (env === "staging" ? routesIn(r, "staging") || routesIn(r, "production") : routesIn(r, "production")));

/** One scenario per route-table row per environment. */
export function routeScenarios(table) {
  const out = [];
  for (const env of ENVIRONMENTS) {
    const staging = env === "staging";
    for (const component of Object.keys(table).sort()) {
      for (const row of rowsFor(table, env, component)) {
        const own = routesIn(row, env);
        out.push({
          id: `routes.${env}-${component}-${slugOf(row.path)}`,
          title: `Given ${env}${own ? "" : " and a route production serves"}, when ${row.path} (${row.match}) is requested${staging ? " through Access" : " without credentials"}, then ${component} answers it ${mustBe200(row) ? "200" : "below 500"}`,
          boundary: "B19",
          environments: [env],
          needs: staging ? ["access"] : [],
          order: "last",
          targets: (ctx) => (ctx.components.deployed.includes(component) ? [component] : []),
          run: guarded(async (ctx) => {
            const res = await ctx.http.request(ctx.url(row.path), staging ? { withAccess: true } : {});
            return judge(row, res);
          }),
        });
      }
    }
  }
  return out;
}
