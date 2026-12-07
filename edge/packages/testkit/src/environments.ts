// Environment facts (INFRA-0003): the one place that says what each
// environment is called, where it lives, what its token audience is and which
// routes each Worker has (D-44, D-46). The environments checker
// (development/scripts/environments/) imports this file directly, so it is
// erasable TypeScript only, with no imports: Node strips the types and runs it.
// Errors are values, never throws.

export const ENVIRONMENTS = ["local", "staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const DEPLOYED_ENVIRONMENTS = ["staging", "production"] as const;
export type DeployedEnvironment = (typeof DEPLOYED_ENVIRONMENTS)[number];

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

/** The Cloudflare zone every route is on (by name; never an id, D-06). */
export const ZONE_NAME = "stephengilboy.com";

const HOSTS: Readonly<Record<Environment, string>> = {
  // RFC 6761 reserves .test: it never resolves, so a local test can't reach
  // a real host by accident.
  local: "polyphony.test",
  staging: "staging.stephengilboy.com",
  production: "stephengilboy.com",
};

/** A component is a Worker's directory name under edge/workers/. */
export const COMPONENT_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export type RoutePath = { readonly path: string; readonly match: "prefix" | "exact" };
export type Route = { pattern: string; zone_name: string };

/**
 * D-44's route table, with D-80/D-81's Overture rows. The host is the only
 * variable. A prefix path becomes `HOST<path>*`; an exact one is `HOST<path>`.
 * A component with no row (every Motif, D-02) has no routes.
 */
export const ROUTE_TABLE: Readonly<Record<string, readonly RoutePath[]>> = {
  cadence: [
    { path: "/mcp", match: "prefix" },
    { path: "/.well-known/oauth-protected-resource/mcp", match: "prefix" },
  ],
  fermata: [
    { path: "/oauth", match: "prefix" },
    { path: "/.well-known/oauth-authorization-server", match: "prefix" },
    { path: "/.well-known/openid-configuration", match: "prefix" },
  ],
  overture: [
    { path: "/connect", match: "prefix" },
    { path: "/chat", match: "prefix" },
    { path: "/", match: "exact" },
    { path: "/llms.txt", match: "exact" },
    { path: "/.well-known/ai-catalog.json", match: "exact" },
  ],
};

export function isEnvironment(env: string): env is Environment {
  return (ENVIRONMENTS as readonly string[]).includes(env);
}

function unknownEnvironment(env: string): { ok: false; reason: string } {
  return {
    ok: false,
    reason: `unknown environment ${JSON.stringify(env)}: expected one of ${ENVIRONMENTS.join(", ")}`,
  };
}

function badComponent(component: string): { ok: false; reason: string } {
  return {
    ok: false,
    reason: `bad component name ${JSON.stringify(component)}: expected lower-case words joined by single hyphens`,
  };
}

export function hostFor(env: string): Result<string> {
  if (!isEnvironment(env)) return unknownEnvironment(env);
  return { ok: true, value: HOSTS[env] };
}

export function originFor(env: string): Result<string> {
  const host = hostFor(env);
  if (!host.ok) return host;
  return { ok: true, value: `https://${host.value}` };
}

/** The MCP resource URL, which is also the token audience (D-46). */
export function mcpResourceUrl(env: string): Result<string> {
  const origin = originFor(env);
  if (!origin.ok) return origin;
  return { ok: true, value: `${origin.value}/mcp` };
}

/** The `aud` a token for this environment carries: its MCP resource URL. */
export function audienceFor(env: string): Result<string> {
  return mcpResourceUrl(env);
}

export function workerName(component: string, env: string): Result<string> {
  if (!COMPONENT_RE.test(component)) return badComponent(component);
  if (!isEnvironment(env)) return unknownEnvironment(env);
  return { ok: true, value: `polyphony-${component}-${env}` };
}

/** The routes a Worker must have in an environment: none for local. */
export function routesFor(component: string, env: string): Result<Route[]> {
  if (!COMPONENT_RE.test(component)) return badComponent(component);
  if (!isEnvironment(env)) return unknownEnvironment(env);
  const rows = Object.hasOwn(ROUTE_TABLE, component) ? ROUTE_TABLE[component] : undefined;
  if (env === "local" || rows === undefined) return { ok: true, value: [] };
  const host = HOSTS[env];
  return {
    ok: true,
    value: rows.map((r) => ({
      pattern: `${host}${r.path}${r.match === "prefix" ? "*" : ""}`,
      zone_name: ZONE_NAME,
    })),
  };
}

/**
 * For CAD-0003's test that a staging token is refused by production's
 * Cadence: the audience a staging token carries, and the one production
 * expects.
 */
export const AUDIENCE_FIXTURES = {
  stagingTokenAudience: `https://${HOSTS.staging}/mcp`,
  productionExpectedAudience: `https://${HOSTS.production}/mcp`,
} as const;
