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

/** Whether any row env routes (any component) catches path: an exact row its path only, a prefix row (HOST<path>*) every path that starts with it. */
export const caught = (table, env, path) =>
  Object.values(table).some((rows) => rows.some((r) => routesIn(r, env) && (r.match === "exact" ? r.path === path : path.startsWith(r.path))));

/** Paths just outside a component's exact rows in env that no row env routes catches. */
export function outsidePaths(table, env, component) {
  const near = (table[component] ?? []).filter((r) => r.match === "exact" && routesIn(r, env)).flatMap((r) => (r.path === "/" ? ["/x"] : [`${r.path}x`, `${r.path}/`]));
  return [...new Set(near)].filter((p) => !caught(table, env, p));
}

/** Judges answers to paths outside every row: each must carry no Worker's signal. */
export function judgeOutside(answers) {
  const bad = [];
  const good = [];
  for (const { path, res } of answers) {
    const signal = workerSignal(res);
    if (signal !== null) bad.push(`${path} answered ${res.status} with ${signal}, but no row routes it`);
    else good.push(`${path} answered ${res.status}`);
  }
  return bad.length ? fail(bad.join("; ")) : pass(`no Worker answered: ${good.join("; ")}`);
}

/** One scenario per environment per component with exact rows there: paths just outside them reach no Worker (FU-081, FU-481). */
export function outsideScenarios(table) {
  const out = [];
  for (const env of ENVIRONMENTS) {
    const staging = env === "staging";
    for (const component of Object.keys(table).sort()) {
      const paths = outsidePaths(table, env, component);
      if (paths.length === 0) continue;
      out.push({
        id: `routes.${env}-${component}-outside-exact`,
        title: `Given ${env}, when paths just outside ${component}'s exact rows (each plus "x" or "/", none routed) are requested${staging ? " through Access" : " without credentials"}, then no Worker answers them`,
        boundary: "B19",
        environments: [env],
        needs: staging ? ["access"] : [],
        order: "last",
        targets: (ctx) => (ctx.components.deployed.includes(component) ? [component] : []),
        run: guarded(async (ctx) => {
          const answers = [];
          for (const path of paths) answers.push({ path, res: await ctx.http.request(ctx.url(path), staging ? { withAccess: true } : {}) });
          return judgeOutside(answers);
        }),
      });
    }
  }
  return out;
}

/** One scenario per environment: a page shell file under /connect/assets/ answers 200 with Overture's signal (FU-481). */
export function assetScenarios(manifest) {
  const files = Object.keys(manifest.files ?? {});
  return ENVIRONMENTS.map((env) => {
    const staging = env === "staging";
    return {
      id: `routes.${env}-overture-asset`,
      title: `Given ${env}, when a file of the page shell's SRI manifest under /connect/assets/ is requested${staging ? " through Access" : " without credentials"}, then Overture answers it 200`,
      boundary: "B19",
      environments: [env],
      needs: staging ? ["access"] : [],
      order: "last",
      targets: (ctx) => (ctx.components.deployed.includes("overture") ? ["overture"] : []),
      run: guarded(async (ctx) => {
        if (manifest.path !== "/connect/assets/" || files.length === 0) return fail("the page shell's asset manifest names no file under /connect/assets/");
        const path = `${manifest.path}${files[0]}`;
        const res = await ctx.http.request(ctx.url(path), staging ? { withAccess: true } : {});
        return judge({ path, match: "exact" }, res);
      }),
    };
  });
}
