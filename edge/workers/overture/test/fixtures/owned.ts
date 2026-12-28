// Every path Overture answers, and which of them the route table names
// (FU-945). Overture's catch-all row brings it every path (D-425), so it
// doesn't count as naming one.
import { type DeployedEnvironment, ROUTE_TABLE, type RoutePath } from "@polyphony/testkit/environments";
import { CHAT_PATHS, OWNED_EXACT, OWNED_PREFIXES } from "../../src/domain/routes.ts";

/** Paths Overture owns under each of its prefixes: a new prefix is a type error until it has one, and a prefix that answers pages behind different switches needs one of each. */
const UNDER: Readonly<Record<keyof typeof OWNED_PREFIXES, readonly [string, ...string[]]>> = {
  "/connect/assets/": ["/connect/assets/tokens.css"],
  "/draft/": [`/draft/${"A".repeat(43)}`],
  "/pages/": ["/pages/home", "/pages/home.md"],
};

export const OWNED_PATHS: readonly string[] = [...Object.keys(OWNED_EXACT), ...Object.keys(CHAT_PATHS), ...Object.values(UNDER).flat()];

const isCatchAll = (r: RoutePath) => r.path === "/" && r.match === "prefix";
const routesIn = (r: RoutePath, env: DeployedEnvironment) => r.environments === undefined || r.environments.includes(env);

/** Whether one of Overture's named rows routes `path` in `env`. */
export const namedIn = (env: DeployedEnvironment, path: string): boolean =>
  (ROUTE_TABLE["overture"] ?? []).some((r) => !isCatchAll(r) && routesIn(r, env) && (r.match === "exact" ? r.path === path : path.startsWith(r.path)));

/** Whether `path` has a row that no environment routes: a page closed everywhere, which every deploy's config must answer with a 404. */
export const closedEverywhere = (path: string): boolean => (ROUTE_TABLE["overture"] ?? []).some((r) => r.environments?.length === 0 && (r.match === "exact" ? r.path === path : path.startsWith(r.path)));

/** The path of every row, any Worker's, that `env` doesn't route. */
export const unroutedRows = (env: DeployedEnvironment): readonly string[] =>
  Object.values(ROUTE_TABLE).flat().filter((r) => !routesIn(r, env)).map((r) => r.path);
