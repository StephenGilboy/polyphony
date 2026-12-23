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
// Status alone can't tell: a path no route takes answers the origin's 522 on
// both hosts. Overture's catch-all (D-425) leaves no such path, so paths
// outside every named row must answer its 404, and each page must answer 200
// with a query string too, which an exact route alone misses (FU-921). An exact row production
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

/** The route table's catch-all, HOST/* (D-425): it has no path of its own to ask, so outsideScenarios covers it. */
export const isCatchAll = (row) => row.path === "/" && row.match === "prefix";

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
export const rowsFor = (table, env, component) => (table[component] ?? []).filter((r) => !isCatchAll(r)).filter((r) => (env === "staging" ? routesIn(r, "staging") || routesIn(r, "production") : routesIn(r, "production")));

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

/** Whether any named row env routes (any component) catches path: an exact row its path only, a prefix row (HOST<path>*) every path that starts with it. The catch-all isn't a named row. */
export const caught = (table, env, path) =>
  Object.values(table).some((rows) => rows.some((r) => !isCatchAll(r) && routesIn(r, env) && (r.match === "exact" ? r.path === path : path.startsWith(r.path))));

/** Paths only the catch-all takes in env: each of the component's exact rows plus "x" or "/", and every row of the table env doesn't route. */
export function outsidePaths(table, env, component) {
  const near = (table[component] ?? []).filter((r) => r.match === "exact" && routesIn(r, env)).flatMap((r) => (r.path === "/" ? ["/x"] : [`${r.path}x`, `${r.path}/`]));
  const elsewhere = Object.values(table).flat().filter((r) => !routesIn(r, env)).map((r) => r.path);
  return [...new Set([...near, ...elsewhere])].filter((p) => !caught(table, env, p));
}

/** Judges answers to paths outside every named row: each must be the catch-all Worker's own 404 (D-425). */
export function judgeOutside(answers) {
  const bad = [];
  const good = [];
  for (const { path, res } of answers) {
    const at = `${path} answered ${res.status}`;
    if (workerSignal(res) === null) bad.push(`${at} without a Worker's signal, not Overture's 404`);
    else if (res.status !== 404) bad.push(`${at}, not Overture's 404`);
    else good.push(at);
  }
  return bad.length ? fail(bad.join("; ")) : pass(good.join("; "));
}

/** One scenario per environment for the component with the catch-all row: paths outside every named row answer its 404 (FU-081, FU-481, D-425). */
export function outsideScenarios(table) {
  return ENVIRONMENTS.flatMap((env) =>
    Object.keys(table).sort().filter((c) => table[c].some((r) => isCatchAll(r) && routesIn(r, env))).map((component) =>
      pathsScenario(env, component, "outside-exact", `paths just outside ${component}'s exact rows (each plus "x" or "/") and rows ${env} doesn't route are requested`, `${component} answers each 404`, async (ask) => {
        const answers = [];
        for (const path of outsidePaths(table, env, component)) answers.push({ path, res: await ask(path) });
        return judgeOutside(answers);
      })));
}

/** What a shared link picks up: Facebook's click id, which an exact route alone would miss (FU-921). */
const TRACKED = "?fbclid=live-check";

/** One scenario per environment per component with pages there: every page production serves answers 200 with a query string too. */
export function queryScenarios(table) {
  return ENVIRONMENTS.flatMap((env) =>
    Object.keys(table).sort().filter((c) => table[c].some(mustBe200)).map((component) =>
      pathsScenario(env, component, "query", `each page production serves from ${component} is requested with a query string`, "each answers 200", async (ask) => {
        const judged = [];
        for (const row of table[component].filter(mustBe200)) judged.push(judge({ ...row, path: `${row.path}${TRACKED}` }, await ask(`${row.path}${TRACKED}`)));
        const bad = judged.filter((j) => !j.ok);
        return bad.length ? fail(bad.map((j) => j.detail).join("; ")) : pass(judged.map((j) => j.detail).join("; "));
      })));
}

/** A scenario that asks several paths of one component in env, through Access on staging only. */
function pathsScenario(env, component, name, when, then, run) {
  const staging = env === "staging";
  return {
    id: `routes.${env}-${component}-${name}`,
    title: `Given ${env}, when ${when}${staging ? " through Access" : " without credentials"}, then ${then}`,
    boundary: "B19",
    environments: [env],
    needs: staging ? ["access"] : [],
    order: "last",
    targets: (ctx) => (ctx.components.deployed.includes(component) ? [component] : []),
    run: guarded((ctx) => run((path) => ctx.http.request(ctx.url(path), staging ? { withAccess: true } : {}))),
  };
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
