// Environment facts (INFRA-0003): the one place that says what each
// environment is called, what its token audience is and which routes each
// Worker has (D-44, D-46). Where a deployed environment lives is the
// deploying Owner's config, never a constant here (D-104). The environments checker
// (development/scripts/environments/) imports this file directly, so it is
// erasable TypeScript only, with no imports: Node strips the types and runs it.
// Errors are values, never throws.

export const ENVIRONMENTS = ["local", "staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const DEPLOYED_ENVIRONMENTS = ["staging", "production"] as const;
export type DeployedEnvironment = (typeof DEPLOYED_ENVIRONMENTS)[number];

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

// RFC 6761 reserves .test: it never resolves, so a local test can't reach a
// real host by accident. Local is the only host that is a constant.
export const LOCAL_HOST = "polyphony.test";

// Hosts and the Owner's identity are deploy config, never constants (D-104):
// whoever deploys Polyphony is its Owner, and nothing falls back to anyone
// else's values. The committed wrangler.jsonc holds these placeholders; the
// wrangler guard fills them for the chosen environment at deploy.
export const HOST_PLACEHOLDER = "{{host}}";
export const ZONE_PLACEHOLDER = "{{zone}}";

/** A deployed environment's host and the Cloudflare zone it is on (by name; never an id, D-06). */
export type EnvHost = { readonly host: string; readonly zone: string };
export type Hosts = Readonly<Record<DeployedEnvironment, EnvHost>>;

/** The variables that carry each deployed environment's host and zone. Every call needs both envs', so they can be compared. */
export const HOST_VARS = {
  staging: { host: "POLYPHONY_STAGING_HOST", zone: "POLYPHONY_STAGING_ZONE" },
  production: { host: "POLYPHONY_PRODUCTION_HOST", zone: "POLYPHONY_PRODUCTION_ZONE" },
} as const;

/** The Owner's identity (D-104), set per environment by whoever deploys. Some are secrets (D-06): errors name them, never their values. */
export const IDENTITY_VARS = [
  "POLYPHONY_OWNER_DISPLAY_NAME",
  "POLYPHONY_SITE_NAME",
  "POLYPHONY_OWNER_EMAIL",
  "POLYPHONY_OWNER_SUBJECT_ID",
  "POLYPHONY_ACCESS_OWNER_IDENTITY",
  "POLYPHONY_LICENCE_HOLDER",
  "POLYPHONY_CONTENT_LICENCE",
  "POLYPHONY_LICENCE_REQUEST_POINTER",
] as const;
export type IdentityVar = (typeof IDENTITY_VARS)[number];

export const DEPLOY_CONFIG_VARS: readonly string[] = [
  HOST_VARS.staging.host,
  HOST_VARS.staging.zone,
  HOST_VARS.production.host,
  HOST_VARS.production.zone,
  ...IDENTITY_VARS,
];

/**
 * SYNTHETIC SAMPLE, never deployed: the neutral starting point the repo
 * ships (D-104). readDeployConfig refuses any of its values, and its hosts
 * are on example.com, which nobody can route.
 */
export const SAMPLE_DEPLOY_CONFIG: Readonly<Record<string, string>> = {
  POLYPHONY_STAGING_HOST: "staging.example.com",
  POLYPHONY_STAGING_ZONE: "example.com",
  POLYPHONY_PRODUCTION_HOST: "example.com",
  POLYPHONY_PRODUCTION_ZONE: "example.com",
  POLYPHONY_OWNER_DISPLAY_NAME: "Example Owner",
  POLYPHONY_SITE_NAME: "Example Site",
  POLYPHONY_OWNER_EMAIL: "owner@example.com",
  POLYPHONY_OWNER_SUBJECT_ID: "example-owner-subject",
  POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.com",
  POLYPHONY_LICENCE_HOLDER: "Example Owner",
  POLYPHONY_CONTENT_LICENCE: "Example licence",
  POLYPHONY_LICENCE_REQUEST_POINTER: "Example pointer",
};

/** The sample's hosts, for tests that need a pair (synthetic). */
export const SAMPLE_HOSTS: Hosts = {
  staging: { host: "staging.example.com", zone: "example.com" },
  production: { host: "example.com", zone: "example.com" },
};

export type DeployConfig = { hosts: Hosts; identity: Readonly<Record<IdentityVar, string>> };
type Vars = Readonly<Record<string, string | undefined>>;

// A lower-case DNS name of at least two labels whose last label starts with a
// letter: no scheme, port, path, wildcard, trailing dot or IP address.
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOSTNAME_RE = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$`);
// RFC 2606 and RFC 6761 top-level names: never an Owner's real host.
const RESERVED_TLDS = ["test", "example", "invalid", "localhost"];
const MAX_VALUE = 500;

function isRealValue(v: string | undefined): v is string {
  return typeof v === "string" && v.trim() !== "";
}

function valueProblem(name: string, v: string | undefined): string | undefined {
  if (!isRealValue(v)) return `${name} is not set`;
  if (v !== v.trim()) return `${name} has leading or trailing space`;
  if (v.length > MAX_VALUE) return `${name} is longer than ${MAX_VALUE} characters`;
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return `${name} holds a control character`;
  }
  if (v.includes("{{")) return `${name} is still a placeholder`;
  return undefined;
}

// The reason's wording is load-bearing: "deploy config (D-104): " then the
// problems joined by "; ", each naming its variable. infra's
// deploy-config.mjs splits it that way to keep only the host problems, and
// its tests pin the format; change both together.
function fail(problems: string[]): { ok: false; reason: string } {
  return { ok: false, reason: `deploy config (D-104): ${problems.join("; ")}` };
}

/**
 * Each deployed environment's host and zone from the variables. Checks shape
 * only; readDeployConfig adds what a real deploy needs. Errors name the
 * variables, never their values.
 */
export function readHosts(vars: Vars): Result<Hosts> {
  const problems: string[] = [];
  const out: Partial<Record<DeployedEnvironment, EnvHost>> = {};
  for (const env of DEPLOYED_ENVIRONMENTS) {
    const names = HOST_VARS[env];
    const host = vars[names.host];
    const zone = vars[names.zone];
    let ok = true;
    for (const [name, v] of [
      [names.host, host],
      [names.zone, zone],
    ] as const) {
      const p = valueProblem(name, v);
      if (p !== undefined) {
        problems.push(p);
        ok = false;
      } else if (!HOSTNAME_RE.test(v as string)) {
        problems.push(`${name} is not a lower-case DNS name (no scheme, port, path, wildcard, trailing dot or IP address)`);
        ok = false;
      }
    }
    if (!ok) continue;
    const h = host as string;
    const z = zone as string;
    if (h !== z && !h.endsWith(`.${z}`)) {
      problems.push(`${names.host} is not ${names.zone} or a name under it`);
      continue;
    }
    out[env] = { host: h, zone: z };
  }
  if (out.staging && out.production && out.staging.host === out.production.host) {
    problems.push(`${HOST_VARS.staging.host} equals ${HOST_VARS.production.host}: each environment has its own host, so a staging token can't pass in production (D-46)`);
  }
  if (problems.length > 0 || !out.staging || !out.production) return fail(problems);
  return { ok: true, value: { staging: out.staging, production: out.production } };
}

/**
 * Everything a deployed environment needs (D-104): both environments' hosts
 * and zones and the Owner's identity. Refuses a missing, empty or placeholder
 * value, a reserved host, and any value of the synthetic sample. Nothing
 * falls back to a default.
 */
export function readDeployConfig(vars: Vars): Result<DeployConfig> {
  const problems: string[] = [];
  const hosts = readHosts(vars);
  if (!hosts.ok) problems.push(hosts.reason.replace(/^deploy config \(D-104\): /, ""));
  else {
    for (const env of DEPLOYED_ENVIRONMENTS) {
      for (const key of ["host", "zone"] as const) {
        const tld = hosts.value[env][key].split(".").pop() ?? "";
        if (RESERVED_TLDS.includes(tld)) problems.push(`${HOST_VARS[env][key]} is a reserved name (.${tld}) that can't be deployed`);
      }
    }
  }
  const identity: Partial<Record<IdentityVar, string>> = {};
  for (const name of IDENTITY_VARS) {
    const p = valueProblem(name, vars[name]);
    if (p !== undefined) problems.push(p);
    else identity[name] = vars[name] as string;
  }
  const sampled = DEPLOY_CONFIG_VARS.filter((n) => isRealValue(vars[n]) && vars[n] === SAMPLE_DEPLOY_CONFIG[n]);
  if (sampled.length > 0) {
    problems.push(`${sampled.join(", ")} still hold the synthetic sample's values; the sample is a starting point, never deployed`);
  }
  if (problems.length > 0 || !hosts.ok) return fail(problems);
  return { ok: true, value: { hosts: hosts.value, identity: identity as Record<IdentityVar, string> } };
}

/** Cadence's MCP server name per environment (CAD-0005, D-367), which fills {{mcp-server-name}}. */
export const MCP_SERVER_NAME_VAR = "POLYPHONY_MCP_SERVER_NAME";
const MCP_SERVER_NAME_RE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;

/** Why a server name can't be used, or null: lower-case letters, digits and hyphens, 3 to 40 characters, starting with a letter. Never echoes the value. */
export function mcpServerNameProblem(raw: unknown): string | null {
  if (typeof raw !== "string" || raw === "") return `${MCP_SERVER_NAME_VAR} is not set`;
  if (!MCP_SERVER_NAME_RE.test(raw)) return `${MCP_SERVER_NAME_VAR} must be 3 to 40 lower-case letters, digits or hyphens, starting with a letter and not ending with a hyphen`;
  return null;
}

/** A component is a Worker's directory name under edge/workers/. */
export const COMPONENT_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** A route table row; `environments` (default both) limits it to some deployed environments (D-280), none for a page that is closed everywhere (FUG-0019). */
export type RoutePath = { readonly path: string; readonly match: "prefix" | "exact"; readonly environments?: readonly DeployedEnvironment[] };
export type Route = { pattern: string; zone_name: string };

/**
 * D-44's route table, with D-80/D-81's Overture rows. The host is the only
 * variable. A prefix path becomes `HOST<path>*`; an exact one is `HOST<path>`.
 * Overture's `/` prefix row is the catch-all, `HOST/*` (D-425): every request
 * no more specific row takes, a page with a query string among them, reaches
 * Overture, which answers 404 to a path it doesn't own. So a row's
 * `environments` no longer keeps a page off an environment; its Worker must.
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
  // Production serves the home page and its twin (D-369), the legal pages,
  // the page shell's assets that Fermata's pages load (D-261), the chat
  // (OVT-0007), the Owner's Pages (OVT-0011) and robots.txt (FU-909); the connect page and the discovery
  // files stay on staging until their story (OVT-0004).
  overture: [
    { path: "/connect", match: "prefix", environments: ["staging"] },
    { path: "/connect/assets", match: "prefix", environments: ["production"] },
    { path: "/chat", match: "prefix" },
    // OVT-0011 (D-383): the Owner's Pages by slug. Overture's own router says which exist.
    { path: "/pages", match: "prefix" },
    // FUG-0019 (D-463): a draft's page by its link. Closed: no environment routes it by name, and Overture answers its 404 there.
    { path: "/draft", match: "prefix", environments: [] },
    { path: "/", match: "exact" },
    // D-260: every exact page route has an exact .md twin route; / maps to /index.md.
    { path: "/index.md", match: "exact" },
    { path: "/llms.txt", match: "exact", environments: ["staging"] },
    { path: "/.well-known/ai-catalog.json", match: "exact", environments: ["staging"] },
    // OVT-0009 (D-143): the privacy notice and the terms, each with its twin (D-260).
    { path: "/privacy", match: "exact" },
    { path: "/privacy.md", match: "exact" },
    { path: "/terms", match: "exact" },
    { path: "/terms.md", match: "exact" },
    // FU-909: the crawlers' rules; not a page, so no twin.
    { path: "/robots.txt", match: "exact" },
    // D-425 (FU-921): the rest of the host. An exact route misses any request with a query string.
    { path: "/", match: "prefix" },
  ],
  // Staging's mail capture store (D-280, INFRA-0007): staging only.
  "mail-capture": [{ path: "/_mail-capture", match: "prefix", environments: ["staging"] }],
};

/**
 * Components that never deploy to production, whatever the deploy lists say
 * (D-280): the environments check refuses routes or var placeholders in their
 * env.production, and the deploy refuses to put them on production.
 */
export const NEVER_PRODUCTION: readonly string[] = ["mail-capture"];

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

function noHosts(env: string): { ok: false; reason: string } {
  return {
    ok: false,
    reason: `${env}'s host comes from the deploy config (D-104): pass the hosts read by readHosts or readDeployConfig`,
  };
}

/** local's host is the reserved LOCAL_HOST; a deployed env's comes from the deploy config. */
export function hostFor(env: string, hosts?: Hosts): Result<string> {
  if (!isEnvironment(env)) return unknownEnvironment(env);
  if (env === "local") return { ok: true, value: LOCAL_HOST };
  if (hosts === undefined) return noHosts(env);
  return { ok: true, value: hosts[env].host };
}

export function originFor(env: string, hosts?: Hosts): Result<string> {
  const host = hostFor(env, hosts);
  if (!host.ok) return host;
  return { ok: true, value: `https://${host.value}` };
}

/** The MCP resource URL, which is also the token audience (D-46). */
export function mcpResourceUrl(env: string, hosts?: Hosts): Result<string> {
  const origin = originFor(env, hosts);
  if (!origin.ok) return origin;
  return { ok: true, value: `${origin.value}/mcp` };
}

/**
 * The name a component's storage goes by (FER-0004, FU-450): its key in
 * OpenTofu's storage map, its resource names (polyphony-<key>-<env>) and its
 * id placeholders ({{<key>-d1-id-<env>}}). A Motif's drops its motif- prefix.
 */
export function storageKey(component: string): string {
  return component.startsWith("motif-") ? component.slice("motif-".length) : component;
}

/** Fermata's OAuth issuer (FER-0004, D-255): the environment's origin plus /oauth, inside Fermata's routes (D-44). */
export function oauthIssuerUrl(env: string, hosts?: Hosts): Result<string> {
  const origin = originFor(env, hosts);
  if (!origin.ok) return origin;
  return { ok: true, value: `${origin.value}/oauth` };
}

/** The four lifetimes Fermata's FERMATA_LIFETIMES holds (D-240). */
export const FERMATA_LIFETIME_KEYS = ["sign_in_link", "access_token", "grant_visitor", "grant_owner"] as const;

/**
 * What is wrong with the deploy's POLYPHONY_FERMATA_LIFETIMES, or null: a
 * JSON object with exactly the four lifetimes, each a number. Its values
 * are Counterpoint's to judge at Fermata's startup; the problem names the
 * variable, never its value.
 */
export function fermataLifetimesProblem(raw: string | undefined): string | null {
  const bad = "POLYPHONY_FERMATA_LIFETIMES must be a JSON object with exactly sign_in_link, access_token, grant_visitor and grant_owner, each a number";
  if (raw === undefined || raw === "") return bad;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad;
  const keys = Object.keys(v).sort();
  const want = [...FERMATA_LIFETIME_KEYS].sort();
  if (keys.length !== want.length || keys.some((k, i) => k !== want[i])) return bad;
  for (const k of FERMATA_LIFETIME_KEYS) {
    const n = (v as Record<string, unknown>)[k];
    if (typeof n !== "number" || !Number.isFinite(n)) return bad;
  }
  return null;
}

/** The Rate Limiting binding's two allowed periods, in seconds (developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). */
export const RATE_LIMIT_PERIODS = [10, 60] as const;

/** Fermata's sign-in limits as the deploy holds them (FER-0003 PR 3b, D-268): the per-address count and the per-network binding's numbers. */
export type FermataSignInLimits = {
  readonly perEmail: { readonly count: number; readonly window_seconds: number };
  readonly perNetwork: { readonly limit: number; readonly period: number };
};

const isPositiveInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const exactKeys = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join() === [...keys].sort().join();

/**
 * Reads the deploy's POLYPHONY_FERMATA_SIGN_IN_LIMITS: a JSON object with
 * exactly `per_email` ({ count, window_seconds }) and `per_network`
 * ({ limit, period }), each a positive whole number, `period` 10 or 60, and
 * `per_email` inside D-268's bounds (count 1 to 100, window 60 to 86,400 s).
 * The per-email values are Fermata's to judge when the form is used
 * (FERMATA_SIGN_IN_LIMITS, D-268); the per-network ones become the Rate
 * Limiting binding's `simple`. The problem names the variable, never a value.
 */
export function readFermataSignInLimits(raw: string | undefined): Result<FermataSignInLimits> {
  const bad = {
    ok: false as const,
    reason:
      "POLYPHONY_FERMATA_SIGN_IN_LIMITS must be a JSON object with exactly per_email ({ count, window_seconds }) and per_network ({ limit, period }), each a positive whole number, count 1 to 100, window_seconds 60 to 86400, period 10 or 60",
  };
  if (raw === undefined || raw === "") return bad;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (!exactKeys(v, ["per_email", "per_network"])) return bad;
  const e = v["per_email"];
  const n = v["per_network"];
  if (!exactKeys(e, ["count", "window_seconds"]) || !exactKeys(n, ["limit", "period"])) return bad;
  if (!isPositiveInt(e["count"]) || !isPositiveInt(e["window_seconds"]) || !isPositiveInt(n["limit"])) return bad;
  if (!(RATE_LIMIT_PERIODS as readonly unknown[]).includes(n["period"])) return bad;
  // D-268's bounds, which Fermata checks again when the form is used: refused here, at deploy time, too.
  if ((e["count"] as number) > 100 || (e["window_seconds"] as number) < 60 || (e["window_seconds"] as number) > 86_400) return bad;
  return {
    ok: true,
    value: Object.freeze({
      perEmail: Object.freeze({ count: e["count"], window_seconds: e["window_seconds"] }),
      perNetwork: Object.freeze({ limit: n["limit"], period: n["period"] as number }),
    }),
  };
}

/** What is wrong with the deploy's POLYPHONY_FERMATA_SIGN_IN_LIMITS, or null. */
export function fermataSignInLimitsProblem(raw: string | undefined): string | null {
  const r = readFermataSignInLimits(raw);
  return r.ok ? null : r.reason;
}

/** A Rate Limiting binding's numbers as the deploy holds them. */
export type CadenceLimit = { readonly limit: number; readonly period: number };

/** Cadence's per-Grant limit (CAD-0004, D-327), which becomes GRANT_LIMIT's `simple`. */
export const readCadenceGrantLimit = (raw: string | undefined): Result<CadenceLimit> => readCadenceLimit("POLYPHONY_CADENCE_GRANT_LIMIT", raw);

/** Cadence's limit on the pages Overture composes (FU-852), which becomes PAGE_LIMIT's `simple`. */
export const readCadencePageLimit = (raw: string | undefined): Result<CadenceLimit> => readCadenceLimit("POLYPHONY_CADENCE_PAGE_LIMIT", raw);

/**
 * Reads one of Cadence's limits from its deploy variable: a JSON object with
 * exactly `limit` (a positive whole number) and `period` (10 or 60). The
 * problem names the variable, never a value.
 */
function readCadenceLimit(name: string, raw: string | undefined): Result<CadenceLimit> {
  const bad = { ok: false as const, reason: `${name} must be a JSON object with exactly limit (a positive whole number) and period (10 or 60)` };
  if (raw === undefined || raw === "") return bad;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (!exactKeys(v, ["limit", "period"]) || !isPositiveInt(v["limit"])) return bad;
  if (!(RATE_LIMIT_PERIODS as readonly unknown[]).includes(v["period"])) return bad;
  return { ok: true, value: Object.freeze({ limit: v["limit"], period: v["period"] as number }) };
}

/** What is wrong with the deploy's POLYPHONY_CADENCE_PAGE_LIMIT, or null. */
export function cadencePageLimitProblem(raw: string | undefined): string | null {
  const r = readCadencePageLimit(raw);
  return r.ok ? null : r.reason;
}

/** What is wrong with the deploy's POLYPHONY_CADENCE_GRANT_LIMIT, or null. */
export function cadenceGrantLimitProblem(raw: string | undefined): string | null {
  const r = readCadenceGrantLimit(raw);
  return r.ok ? null : r.reason;
}

/** The eight keys of Cadence's Health policy (CAD-0006, D-391): Counterpoint's HealthPolicy fields. */
export const CADENCE_HEALTH_POLICY_KEYS = [
  "open_after_failures",
  "close_after_successes",
  "probe_timeout_ms",
  "slow_probe_ms",
  "isolate_open_after",
  "isolate_cool_down_secs",
  "snapshot_fresh_secs",
  "snapshot_max_age_secs",
] as const;

/**
 * The longest probe timeout, in milliseconds: half of Cadence's one-minute
 * Cron Trigger (D-390). A plain copy of Counterpoint's MAX_PROBE_TIMEOUT_MS,
 * so the deploy checks it without loading WASM; a test in
 * edge/packages/counterpoint/test fails if the two differ.
 */
export const MAX_PROBE_TIMEOUT_MS = 30_000;

/**
 * What is wrong with the deploy's POLYPHONY_CADENCE_HEALTH_POLICY, or null:
 * a JSON object with exactly the eight Health policy keys, each a positive
 * whole number, and `probe_timeout_ms` at most MAX_PROBE_TIMEOUT_MS. The
 * other rules (slow below the timeout, max age at least fresh) are
 * Counterpoint's to judge when the probe runs. The problem names the
 * variable, never its value.
 */
export function cadenceHealthPolicyProblem(raw: string | undefined): string | null {
  const bad = `POLYPHONY_CADENCE_HEALTH_POLICY must be a JSON object with exactly ${CADENCE_HEALTH_POLICY_KEYS.join(", ")}, each a positive whole number, probe_timeout_ms at most ${MAX_PROBE_TIMEOUT_MS}`;
  if (raw === undefined || raw === "") return bad;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (!exactKeys(v, CADENCE_HEALTH_POLICY_KEYS)) return bad;
  if (!CADENCE_HEALTH_POLICY_KEYS.every((k) => isPositiveInt(v[k]))) return bad;
  if ((v["probe_timeout_ms"] as number) > MAX_PROBE_TIMEOUT_MS) return bad;
  return null;
}

/** Fermata's per-network limit on its public OAuth endpoints as the deploy holds it (FU-727, D-359): the binding's numbers. */
export type FermataOAuthLimit = { readonly limit: number; readonly period: number };

/**
 * Reads the deploy's POLYPHONY_FERMATA_OAUTH_LIMIT: a JSON object with
 * exactly `limit` (requests per endpoint and network, a positive whole
 * number) and `period` (10 or 60), which become OAUTH_NETWORK_LIMIT's
 * `simple`. The problem names the variable, never a value.
 */
export function readFermataOAuthLimit(raw: string | undefined): Result<FermataOAuthLimit> {
  const bad = { ok: false as const, reason: "POLYPHONY_FERMATA_OAUTH_LIMIT must be a JSON object with exactly limit (a positive whole number) and period (10 or 60)" };
  if (raw === undefined || raw === "") return bad;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return bad;
  }
  if (!exactKeys(v, ["limit", "period"]) || !isPositiveInt(v["limit"])) return bad;
  if (!(RATE_LIMIT_PERIODS as readonly unknown[]).includes(v["period"])) return bad;
  return { ok: true, value: Object.freeze({ limit: v["limit"], period: v["period"] as number }) };
}

/** What is wrong with the deploy's POLYPHONY_FERMATA_OAUTH_LIMIT, or null. */
export function fermataOAuthLimitProblem(raw: string | undefined): string | null {
  const r = readFermataOAuthLimit(raw);
  return r.ok ? null : r.reason;
}

/** The `aud` a token for this environment carries: its MCP resource URL. */
export function audienceFor(env: string, hosts?: Hosts): Result<string> {
  return mcpResourceUrl(env, hosts);
}

export function workerName(component: string, env: string): Result<string> {
  if (!COMPONENT_RE.test(component)) return badComponent(component);
  if (!isEnvironment(env)) return unknownEnvironment(env);
  return { ok: true, value: `polyphony-${component}-${env}` };
}

function buildRoutes(component: string, env: string, host: string, zone: string): Result<Route[]> {
  if (!COMPONENT_RE.test(component)) return badComponent(component);
  if (!isEnvironment(env)) return unknownEnvironment(env);
  const rows = Object.hasOwn(ROUTE_TABLE, component) ? ROUTE_TABLE[component] : undefined;
  if (env === "local" || rows === undefined) return { ok: true, value: [] };
  return {
    ok: true,
    value: rows.filter((r) => r.environments === undefined || (r.environments as readonly string[]).includes(env)).map((r) => ({ pattern: `${host}${r.path}${r.match === "prefix" ? "*" : ""}`, zone_name: zone })),
  };
}

/** The routes a Worker's committed wrangler.jsonc holds: the table with {{host}} and {{zone}} (D-104); none for local. */
export function routeTemplateFor(component: string, env: string): Result<Route[]> {
  return buildRoutes(component, env, HOST_PLACEHOLDER, ZONE_PLACEHOLDER);
}

/** The routes a Worker is deployed with: the table on the env's configured host and zone; none for local. */
export function routesFor(component: string, env: string, hosts?: Hosts): Result<Route[]> {
  if (env === "staging" || env === "production") {
    if (!COMPONENT_RE.test(component)) return badComponent(component);
    if (hosts === undefined) return noHosts(env);
    return buildRoutes(component, env, hosts[env].host, hosts[env].zone);
  }
  return buildRoutes(component, env, "", "");
}

/**
 * For CAD-0003's test that a staging token is refused by production's
 * Cadence: the audience a staging token carries, and the one production
 * expects. Synthetic: built from the sample's example.com hosts.
 */
export const AUDIENCE_FIXTURES = {
  stagingTokenAudience: `https://${SAMPLE_HOSTS.staging.host}/mcp`,
  productionExpectedAudience: `https://${SAMPLE_HOSTS.production.host}/mcp`,
} as const;
