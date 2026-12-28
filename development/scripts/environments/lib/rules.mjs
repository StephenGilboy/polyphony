// The environment rules for a Worker's wrangler.jsonc (INFRA-0003; D-44,
// D-46, D-47). Pure: takes parsed configs, returns findings, never throws and
// never reads a file. Every finding is reported, not only the first.
//
// checkWorker(component, config) -> { findings, refs }
// checkAll([{ file, component, config }]) -> findings, each with its file,
//   including the cross-Worker rule: no resource id or name in two
//   environments.
// deployConfigFor(component, env, config, hosts, facts) -> { ok, value } | { ok, reason }:
//   the config the guard hands wrangler: the checked config with only the
//   chosen env, its routes on that env's configured host and zone, and its
//   vars' placeholders filled: {{mcp-url}} from the hosts, and staging's
//   {{access-team-domain}}, {{access-aud}}, {{access-ci-client-id}} and
//   {{mail-capture-address}} from facts.access, which the deploy reads from
//   staging's state (D-104; CAD-0002; INFRA-0007); Fermata's
//   {{oauth-issuer}} from the hosts, {{owner-subject-id}} and
//   {{fermata-lifetimes}} and {{fermata-sign-in-limits}} from facts, each
//   listed Rate Limiting binding's numbers from its own deploy config
//   (facts.signInLimits for Fermata's sign-in, facts.oauthLimit for its OAuth
//   endpoints (FU-727), facts.grantLimit and facts.pageLimit for
//   Cadence's, CAD-0004 and FU-852)
//   (FER-0003 PR 3b, RATELIMIT_FILLS), and each D1/KV id placeholder
//   {{<component>-<d1|kv>-id-<env>}} from facts.storage, the environment's
//   storage ids by component (FER-0004, FU-450).
// A finding is { path, rule, message }. The rules are listed, with why, in
// development/scripts/environments/README.md.

import {
  COMPONENT_RE,
  DEPLOYED_ENVIRONMENTS,
  HOST_PLACEHOLDER,
  NEVER_PRODUCTION,
  ZONE_PLACEHOLDER,
  cadenceHealthPolicyProblem,
  fermataLifetimesProblem,
  MCP_SERVER_NAME_VAR,
  mcpServerNameProblem,
  mcpResourceUrl,
  RATE_LIMIT_PERIODS,
  readFermataSignInLimits,
  readCadenceGrantLimit, readCadencePageLimit,
  readFermataOAuthLimit,
  oauthIssuerUrl,
  routeTemplateFor,
  routesFor,
  storageKey,
  workerName,
} from "../../../../edge/packages/testkit/src/environments.ts";
import { RECIPIENTS, VERIFYING_KEYS, parseRecipients, parseVerifyingKeys } from "../../backup/lib/recovery-keys.mjs";
import { tonicFrameProblem } from "./tonic.mjs";
import { FUGUE_CONFIG_PLACEHOLDER, SITE_ORIGIN_PLACEHOLDER, readFugueConfig, siteOrigin } from "./fugue.mjs";
import { OVERTURE_CHAT_LIMIT_PLACEHOLDERS, OVERTURE_CHAT_PLACEHOLDER, OVERTURE_SITE_PLACEHOLDERS, SITE_NUMBERS_PLACEHOLDER, overtureChatVar, overtureSiteValue, readOvertureChat, readOvertureSite, siteNumbers } from "./overture.mjs";

// Cadence's MCP server name per environment (CAD-0005, D-367), which fills {{mcp-server-name}}; its check lives with the deploy config's other readers.
export { MCP_SERVER_NAME_VAR, mcpServerNameProblem };

const README = "development/scripts/environments/README.md";

// Cloudflare's public Turnstile test keys (developers.cloudflare.com/turnstile/troubleshooting/testing/):
// sitekeys 1x, 2x or 3x, twenty zeros, two letters; secrets 1x, 2x or 3x,
// thirty-one zeros, AA. The same shapes as Fermata's own isTestKey (D-267).
const TURNSTILE_TEST_SITEKEY = /^[123]x0{20}[A-F]{2}$/;
const TURNSTILE_TEST_SECRET = /^[123]x0{31}AA$/;
/** Whether a value is one of Cloudflare's public Turnstile test keys. */
export const isTurnstileTestKey = (v) => typeof v === "string" && (TURNSTILE_TEST_SITEKEY.test(v) || TURNSTILE_TEST_SECRET.test(v));
/** Whether a var's value holds a test key anywhere: itself, or any string inside an object or list it holds. */
const holdsTurnstileTestKey = (v) => (isObject(v) || Array.isArray(v) ? Object.values(v).some(holdsTurnstileTestKey) : isTurnstileTestKey(v));

// Keys the conventions know, per level. Anything else is a finding that
// points to the README: a new key arrives with its rule and its test.
const LEVEL_KEYS = [
  "name",
  "workers_dev",
  "preview_urls",
  "routes",
  "vars",
  "observability",
  "compatibility_date",
  "compatibility_flags",
  "upload_source_maps",
  "kv_namespaces",
  "d1_databases",
  "r2_buckets",
  "services",
  "durable_objects",
  "migrations",
  "exports",
  "queues",
  "assets",
  "ratelimits",
  "send_email",
  "triggers",
  "ai",
];
const TOP_KEYS = new Set(["$schema", "main", "env", ...LEVEL_KEYS]);
const ENV_KEYS = new Set(LEVEL_KEYS);

// Keys refused outright, with the reason, wherever they appear.
const REFUSED = {
  account_id: "the account comes from the deploy's credentials, never the repo (D-06)",
  route: "use routes, checked against the route table (D-44)",
  previews: "Worker Previews run outside the environments and outside Access",
  keep_vars: "vars come only from this file",
  preview_id: "a preview resource is a second, unchecked binding target",
  preview_database_id: "a preview resource is a second, unchecked binding target",
  preview_bucket_name: "a preview resource is a second, unchecked binding target",
  remote: "a local binding must never reach a deployed resource",
  legacy_env: "environments are always separate Workers (D-46)",
};

const OBSERVABILITY_KEYS = new Set(["enabled", "head_sampling_rate", "logs", "issues"]);
const OBSERVABILITY_LOGS_KEYS = new Set(["enabled", "head_sampling_rate", "invocation_logs"]);
const OBSERVABILITY_ISSUES_KEYS = new Set(["enabled"]);
// OPS-0004 (D-305, D-306): what every deployed env writes, exactly. Workers
// Logs on, every request sampled, no invocation logs (each records the
// request's URL, and a Sign-in link's token is in its path, D-266), and
// Workers Issues on, which the Worker errors alert listens to.
export const OBSERVABILITY = Object.freeze({
  enabled: true,
  logs: Object.freeze({ enabled: true, invocation_logs: false, head_sampling_rate: 1 }),
  issues: Object.freeze({ enabled: true }),
});
const MIGRATION_KEYS = new Set(["tag", "new_classes", "new_sqlite_classes", "renamed_classes", "deleted_classes"]);
// Static assets (OVT-0001, FU-100): every request reaches the Worker first,
// so its one headers module answers everything (D-86), and Cloudflare's own
// HTML and not-found handling stay off; each must be written out.
const ASSETS_KEYS = new Set(["directory", "binding", "run_worker_first", "html_handling", "not_found_handling"]);
const ASSETS_REQUIRED = { run_worker_first: true, html_handling: "none", not_found_handling: "none" };

// Binding kinds. `name` is the binding's own field; `ids` and `names` are
// the resource references (names must be polyphony-...-<env>); `required`
// must be present in staging and production, so Wrangler never provisions a
// resource on deploy.
const LIST_KINDS = {
  kv_namespaces: { keys: ["binding", "id"], name: "binding", ids: ["id"], names: [], required: ["id"] },
  d1_databases: {
    keys: ["binding", "database_id", "database_name", "migrations_dir", "migrations_table"],
    name: "binding",
    ids: ["database_id"],
    names: ["database_name"],
    required: ["database_id", "database_name"],
  },
  r2_buckets: {
    keys: ["binding", "bucket_name", "jurisdiction"],
    name: "binding",
    ids: [],
    names: ["bucket_name"],
    required: ["bucket_name"],
  },
  services: {
    keys: ["binding", "service", "entrypoint"],
    name: "binding",
    ids: [],
    names: ["service"],
    required: ["service"],
  },
};
// Kinds nested one level down: queues.producers[], durable_objects.bindings[].
const NESTED_KINDS = {
  queues: {
    list: "producers",
    spec: { keys: ["binding", "queue", "delivery_delay"], name: "binding", ids: [], names: ["queue"], required: ["queue"] },
  },
  durable_objects: {
    list: "bindings",
    spec: { keys: ["name", "class_name", "script_name"], name: "name", ids: [], names: ["script_name"], required: ["class_name"] },
  },
};

// The placeholders a var may hold, each a whole value, and the environments
// it may appear in (CAD-0002). local deploys nothing, so it has none.
export const VAR_PLACEHOLDERS = {
  "{{mcp-url}}": ["staging", "production"],
  "{{access-team-domain}}": ["staging"],
  "{{access-aud}}": ["staging"],
  // Fermata (FER-0004, D-255): its OAuth issuer, the Owner's SubjectId and its lifetimes.
  "{{oauth-issuer}}": ["staging", "production"],
  "{{owner-subject-id}}": ["staging", "production"],
  "{{fermata-lifetimes}}": ["staging", "production"],
  // Fermata's per-address sign-in limit (FER-0003 PR 3b, D-268), from
  // POLYPHONY_FERMATA_SIGN_IN_LIMITS's per_email.
  "{{fermata-sign-in-limits}}": ["staging", "production"],
  // CI's Access service token's client id (D-280, INFRA-0007): the only
  // identity staging's mail capture store answers.
  "{{access-ci-client-id}}": ["staging"],
  // Staging's capture address (INFRA-0007), from staging's state: one plain
  // word on staging's own host. Fermata reads it too, for staging's sign-in
  // allowlist (FER-0003 PR 4b, D-46).
  "{{mail-capture-address}}": ["staging"],
  // The Sign-in mail's sender (FER-0003 PR 4b, D-269): sign-in@ on the
  // environment's own host. Production's sends only once its domain is
  // onboarded to Email Sending with production's Fermata (FU-135, FU-476).
  "{{sign-in-sender}}": ["staging", "production"],
  // Fermata's pages' privacy link (FER-0003 PR 6, D-318, FU-491): /privacy
  // on the environment's own host. Production's since CAD-0005 (FU-644),
  // where Overture serves /privacy.
  "{{privacy-href}}": ["staging", "production"],
  // Cadence's MCP serverInfo.name (CAD-0005, D-367), from
  // POLYPHONY_MCP_SERVER_NAME: a name per environment, so the Owner's client
  // never mixes up staging and production.
  "{{mcp-server-name}}": ["staging", "production"],
  // The site's name on Fermata's pages (CAD-0005), from the identity
  // config's POLYPHONY_SITE_NAME (D-104).
  "{{site-name}}": ["staging", "production"],
  // Tonic's frame (TON-0005, D-104), from POLYPHONY_TONIC_FRAME. Its publish
  // verifying keys are a generated secret since TON-0007, not a placeholder.
  "{{tonic-frame}}": ["staging", "production"],
  // Cadence's Health policy (CAD-0006, D-391), from
  // POLYPHONY_CADENCE_HEALTH_POLICY: the probe run's thresholds, deploy
  // config per environment, never the repo (D-06).
  "{{cadence-health-policy}}": ["staging", "production"],
  // Overture's privacy notice (OVT-0009, D-143): the components deployed in
  // this environment (Fermata reads the same list for its live Motifs,
  // D-379), and the content licence and its holder (D-119), from the
  // identity config.
  "{{live-components}}": ["staging", "production"],
  "{{content-licence}}": ["staging", "production"],
  "{{licence-holder}}": ["staging", "production"],
  // Fermata's production Turnstile sitekey (CAD-0005, FU-497), from
  // production's state (the widget in the production root). Staging's is
  // Cloudflare's committed test pair (D-267).
  "{{fermata-turnstile-sitekey}}": ["production"],
  // Overture's site config (FU-480, D-104): the Owner's display name from the
  // identity config, and the copy and links from POLYPHONY_OVERTURE_SITE.
  "{{owner-display-name}}": ["staging", "production"],
  "{{site-description}}": ["staging", "production"],
  "{{agent-examples}}": ["staging", "production"],
  "{{owner-jurisdiction}}": ["staging", "production"],
  "{{contact-href}}": ["staging", "production"],
  "{{site-links}}": ["staging", "production"],
  "{{hsts}}": ["staging", "production"],
  // The Owner's "Built here" section on the Home page (FU-753), from the same variable; empty when left out.
  "{{showcase}}": ["staging", "production"],
  // The three numbers Overture's composed pages show (OVT-0011), counted from
  // the deployed commit.
  "{{site-numbers}}": ["staging", "production"],
  // Overture's public chat (OVT-0007): POLYPHONY_OVERTURE_CHAT's session
  // length, limits and caps, with the environment's Turnstile sitekey:
  // production's widget (the overture_turnstile_sitekey output), staging's
  // Cloudflare test sitekey (D-267).
  [OVERTURE_CHAT_PLACEHOLDER]: ["staging", "production"],
  // Fugue's config (FUG-0011): POLYPHONY_FUGUE_CONFIG composed with the
  // licence's name and request pointer, Tonic's frame's source, the
  // protected names and the chat Subject, judged by Fugue's own loader with
  // owner.subject filled from POLYPHONY_OWNER_SUBJECT_ID (environments/lib/fugue.mjs).
  [FUGUE_CONFIG_PLACEHOLDER]: ["staging", "production"],
  // Fugue's site address (FUG-0019), from the environment's own host: refused
  // when the question before publishing can't name it (environments/lib/fugue.mjs).
  [SITE_ORIGIN_PLACEHOLDER]: ["staging", "production"],
  // The nightly copies (OPS-0005, D-396, D-397). Each data Worker's settings:
  // the commit, the recovery keys' public halves (POLYPHONY_BACKUP_RECIPIENTS)
  // and the identity of each store it binds, taken from its own filled
  // bindings, so a copy can't name another store than the one it read. The
  // `backup` Worker gets the public halves that check a copy.
  "{{backup-settings}}": ["staging", "production"],
  "{{backup-verifying-keys}}": ["staging", "production"],
};

/**
 * The placeholders whose filled value anyone may read: the site shows it, or
 * the repo makes it. Every other placeholder is private, a new one included
 * until it is listed here (D-428), so only an upload is given its value.
 */
export const PUBLIC_PLACEHOLDERS = Object.freeze([
  "{{mcp-url}}",
  "{{oauth-issuer}}",
  SITE_ORIGIN_PLACEHOLDER,
  "{{sign-in-sender}}",
  "{{privacy-href}}",
  "{{mcp-server-name}}",
  "{{site-name}}",
  "{{tonic-frame}}",
  "{{live-components}}",
  "{{content-licence}}",
  "{{licence-holder}}",
  "{{fermata-turnstile-sitekey}}",
  "{{owner-display-name}}",
  SITE_NUMBERS_PLACEHOLDER,
  ...OVERTURE_SITE_PLACEHOLDERS,
]);

/** Staging's chat sitekey: Cloudflare's always-passing test sitekey, as Fermata's staging (D-267). */
export const OVERTURE_STAGING_SITEKEY = "1x00000000000000000000AA";

/** The shape Fermata reads a Turnstile key in (edge/workers/fermata/src/domain/sign_in/config.ts). */
export const TURNSTILE_KEY_RE = /^[0-9A-Za-z_-]{20,64}$/;

/** Why a production Turnstile key can't be used, or null: Fermata's shape, and never a public test key (D-267). Never echoes the value. */
export function turnstileKeyProblem(raw, what) {
  if (typeof raw !== "string" || raw === "") return `${what} is missing`;
  if (!TURNSTILE_KEY_RE.test(raw)) return `${what} is not a Turnstile key`;
  if (isTurnstileTestKey(raw)) return `${what} is a public test key, which passes anyone (D-267)`;
  return null;
}

/** The deploy's list of the components live in an environment (OVT-0009), which fills {{live-components}}. */
export const LIVE_COMPONENTS_VAR = "POLYPHONY_LIVE_COMPONENTS";

/** Why a live-components list can't be used, or null: a JSON array of component names, none repeated, none never-production. Never echoes the value. */
export function liveComponentsProblem(raw) {
  if (typeof raw !== "string" || raw === "") return `${LIVE_COMPONENTS_VAR} is not set`;
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    return `${LIVE_COMPONENTS_VAR} is not JSON`;
  }
  if (!Array.isArray(v) || v.length === 0 || !v.every((c) => typeof c === "string" && COMPONENT_RE.test(c))) return `${LIVE_COMPONENTS_VAR} must be a non-empty JSON array of component names`;
  if (new Set(v).size !== v.length) return `${LIVE_COMPONENTS_VAR} names a component twice`;
  if (v.some((c) => NEVER_PRODUCTION.includes(c))) return `${LIVE_COMPONENTS_VAR} names a Worker that is never public (D-280)`;
  return null;
}

// The send_email binding (FER-0003 PR 4b, D-269): { name,
// allowed_sender_addresses: [one address] }. In env.staging and
// env.production the address is exactly {{sign-in-sender}}, which the
// deploy fills with the same sender as the SIGN_IN_SENDER var, so the
// binding can send from that one address only. The top level (local, never
// deployed) names an address on a .test domain.
export const SIGN_IN_SENDER_PLACEHOLDER = "{{sign-in-sender}}";
const SEND_EMAIL_KEYS = new Set(["name", "allowed_sender_addresses"]);
const LOCAL_SENDER_RE = /^[a-z0-9-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/;

export const PRIVACY_HREF_PLACEHOLDER = "{{privacy-href}}";

/** The pages' privacy link in env: https://<host>/privacy, or the reason it can't be made. */
export function privacyHref(env, hosts) {
  const host = hosts?.[env]?.host;
  if (typeof host !== "string" || host === "") return { ok: false, reason: `${PRIVACY_HREF_PLACEHOLDER} needs ${env}'s host in the deploy config` };
  return { ok: true, value: `https://${host}/privacy` };
}

/** The Sign-in mail's sender in env: sign-in@ on that environment's host, or the reason it can't be made. */
export function signInSender(env, hosts) {
  const host = hosts?.[env]?.host;
  if (typeof host !== "string" || host === "") return { ok: false, reason: `${SIGN_IN_SENDER_PLACEHOLDER} needs ${env}'s host in the deploy config` };
  return { ok: true, value: `sign-in@${host}` };
}

// Rate Limiting bindings (FER-0003 PR 3b, D-268): { name, namespace_id,
// simple }. The numbers are deploy config (D-06). Wrangler (and the Workers
// test pool, which reads each environment) refuses a `simple` that isn't
// { limit: <number>, period: 10 | 60 }, so a string placeholder can't stand
// there: in staging and production `simple` is exactly the marker
// UNFILLED_LIMIT, and the deploy replaces both numbers for the bindings
// listed here, by component and binding name, from the deploy config named
// by the placeholder, refusing when it can't. The marker is the strictest
// limit the test pool accepts (a limit must be above 0), so an unfilled
// config could only fail closed. Only the never-deployed top level writes
// real numbers. A namespace_id is a positive integer, unique to one
// binding in one environment across every Worker (two bindings on one
// namespace share their counters).
export const UNFILLED_LIMIT = Object.freeze({ limit: 1, period: 60 });
export const RATELIMIT_FILLS = {
  "fermata:SIGN_IN_IP_LIMIT": { placeholder: "{{fermata-sign-in-network-limit}}", envs: ["staging", "production"] },
  // FU-727 (D-359): Fermata's per-network limit on its public OAuth endpoints, from POLYPHONY_FERMATA_OAUTH_LIMIT.
  "fermata:OAUTH_NETWORK_LIMIT": { placeholder: "{{fermata-oauth-network-limit}}", envs: ["staging", "production"] },
  // CAD-0004 (D-327): Cadence's per-Grant limit, from POLYPHONY_CADENCE_GRANT_LIMIT.
  "cadence:GRANT_LIMIT": { placeholder: "{{cadence-grant-limit}}", envs: ["staging", "production"] },
  // FU-852: Cadence's limit on the pages Overture composes, from POLYPHONY_CADENCE_PAGE_LIMIT.
  "cadence:PAGE_LIMIT": { placeholder: "{{cadence-page-limit}}", envs: ["staging", "production"] },
  // OVT-0007: the chat's per-network and per-session limits, from POLYPHONY_OVERTURE_CHAT.
  "overture:CHAT_IP_LIMIT": { placeholder: OVERTURE_CHAT_LIMIT_PLACEHOLDERS.per_network, envs: ["staging", "production"] },
  "overture:CHAT_SESSION_LIMIT": { placeholder: OVERTURE_CHAT_LIMIT_PLACEHOLDERS.per_session, envs: ["staging", "production"] },
};

/** Each listed binding's numbers, read from its own deploy config (a { limit, period } result). */
const RATELIMIT_READERS = {
  "fermata:SIGN_IN_IP_LIMIT": (facts) => {
    const limits = readFermataSignInLimits(facts?.signInLimits);
    return limits.ok ? { ok: true, value: limits.value.perNetwork } : limits;
  },
  "fermata:OAUTH_NETWORK_LIMIT": (facts) => readFermataOAuthLimit(facts?.oauthLimit),
  "cadence:GRANT_LIMIT": (facts) => readCadenceGrantLimit(facts?.grantLimit),
  "cadence:PAGE_LIMIT": (facts) => readCadencePageLimit(facts?.pageLimit),
  "overture:CHAT_IP_LIMIT": (facts) => chatLimit(facts, "per_network"),
  "overture:CHAT_SESSION_LIMIT": (facts) => chatLimit(facts, "per_session"),
};

function chatLimit(facts, member) {
  const chat = readOvertureChat(facts?.overtureChat);
  return chat.ok ? { ok: true, value: chat.value[member] } : chat;
}
const RATELIMIT_KEYS = new Set(["name", "namespace_id", "simple"]);
const NAMESPACE_ID_RE = /^[1-9][0-9]{0,9}$/;

// A resource id placeholder, by binding kind: the deploy fills it from that
// environment's storage outputs for that component, and only that one.
const ID_KINDS = { d1_databases: "d1", kv_namespaces: "kv" };
// What a filled id must look like: a D1 database's UUID, a KV namespace's 32 hex.
export const STORAGE_ID_RE = { d1: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, kv: /^[0-9a-f]{32}$/ };
// An Owner SubjectId: 43 base64url characters (32 bytes, D-11).
const SUBJECT_ID_RE = /^[A-Za-z0-9_-]{43}$/;

/** The id placeholder a component's binding of this kind may hold in env (by its storage key: a Motif's without motif-). */
export function idPlaceholder(component, kind, env) {
  return `{{${storageKey(component)}-${kind}-id-${env}}}`;
}

/** What is wrong with the deploy's lifetimes value, or null (shape only; Fermata's startup judges the values). */
export function lifetimesProblem(raw) {
  return fermataLifetimesProblem(raw);
}
/** The entrypoint through which a data Worker hands over its sealed copy (OPS-0005). */
export const BACKUP_ENTRYPOINT = "Backup";
/** Cadence's entrypoint for the Owner's Motif switch: reached with the Owner's own login, never from a Worker (CAD-0008, D-433). */
export const OWNER_SWITCH_ENTRYPOINT = "OwnerSwitch";
/** Fermata's entrypoint for the Owner's own pages: who a browser's Owner session stands for, and their Confirmations (FER-0013, D-426). */
export const OWNER_PAGES_ENTRYPOINT = "OwnerPages";
const COMMIT_RE = /^[0-9a-f]{40}$/;
// What the deploy may fill an Access placeholder with: Access's team domain
// (the JWT issuer) and an application audience tag. Cadence reads the same.
export const ACCESS_TEAM_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
export const ACCESS_AUD_RE = /^[A-Za-z0-9._-]{1,128}$/;
// An Access service token's client id: <id>.access.
export const ACCESS_CLIENT_ID_RE = /^[A-Za-z0-9-]{1,64}\.access$/;
// The capture address's local part: one lower-case word, no + and no dot
// (the mail-capture module's rule); its domain must be staging's host.
export const MAIL_CAPTURE_LOCAL_RE = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/;

/** Whether `value` is a capture address on exactly `host`. */
export function isCaptureAddress(value, host) {
  if (typeof value !== "string" || typeof host !== "string") return false;
  const at = value.indexOf("@");
  return at > 0 && value.indexOf("@", at + 1) === -1 && MAIL_CAPTURE_LOCAL_RE.test(value.slice(0, at)) && value.slice(at + 1) === host;
}

const ENTRYPOINT_RE = /^[A-Z][A-Za-z0-9]*$/;
const RESOURCE_PART = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";

function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function resourceNameRe(env) {
  return new RegExp(`^polyphony-${RESOURCE_PART}-${env}$`);
}

/** The path part of a route pattern; "" when it has none. */
function routePath(pattern) {
  const i = pattern.indexOf("/");
  return i < 0 ? "" : pattern.slice(i);
}

function isWholeHost(pattern) {
  const p = routePath(pattern);
  return p === "" || p === "/*" || p === "*";
}

class Findings {
  constructor() {
    this.list = [];
  }
  add(path, rule, message) {
    this.list.push({ path, rule, message });
  }
}

function checkKeys(obj, allowed, prefix, f) {
  for (const key of Object.keys(obj)) {
    const path = `${prefix}${key}`;
    if (has(REFUSED, key)) {
      f.add(path, "refused-key", `${key} is refused: ${REFUSED[key]}`);
    } else if (!allowed.has(key)) {
      f.add(path, "unknown-key", `${key} is not in the conventions; add it to ${README} with a rule and a test`);
    }
  }
}

function checkBindingList(component, env, list, path, spec, kind, f, refs, bindingNames) {
  if (!Array.isArray(list)) {
    f.add(path, "bad-value", "must be a list");
    return;
  }
  const keys = new Set(spec.keys);
  const nameRe = resourceNameRe(env);
  list.forEach((b, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(b)) {
      f.add(at, "bad-value", "must be an object");
      return;
    }
    for (const key of Object.keys(b)) {
      if (has(REFUSED, key)) {
        f.add(`${at}.${key}`, "refused-key", `${key} is refused: ${REFUSED[key]}`);
      } else if (kind === "services" && key === "environment") {
        f.add(`${at}.environment`, "service-environment", "a service binding names the target Worker by its full name, never one of its environments");
      } else if (!keys.has(key)) {
        f.add(`${at}.${key}`, "unknown-key", `${key} is not in the conventions; add it to ${README} with a rule and a test`);
      }
    }
    const name = b[spec.name];
    if (typeof name !== "string" || name === "") {
      f.add(`${at}.${spec.name}`, "bad-value", "the binding needs a name");
    } else {
      bindingNames.add(`${kind}:${name}`);
    }
    if (env !== "local") {
      for (const field of spec.required) {
        if (!has(b, field) || b[field] === "") {
          f.add(at, "binding-resource", `${at} has no ${field}: in ${env} every binding names its resource, or Wrangler would create one on deploy`);
        }
      }
    }
    for (const field of spec.ids) {
      if (!has(b, field)) continue;
      if (typeof b[field] !== "string" || b[field] === "") {
        f.add(`${at}.${field}`, "bad-value", "must be a non-empty string");
        continue;
      }
      if (b[field].includes("{{")) {
        const want = has(ID_KINDS, kind) && env !== "local" ? idPlaceholder(component, ID_KINDS[kind], env) : undefined;
        if (b[field] !== want) {
          f.add(
            `${at}.${field}`,
            "id-placeholder",
            want === undefined
              ? `${JSON.stringify(b[field])}: only a staging or production D1 or KV id may be a placeholder`
              : `${JSON.stringify(b[field])} is not this binding's placeholder: ${component} in ${env} names only ${want}`,
          );
          continue;
        }
      }
      refs.push({ env, path: `${at}.${field}`, value: b[field] });
    }
    for (const field of spec.names) {
      if (!has(b, field)) continue;
      const v = b[field];
      if (typeof v !== "string" || !nameRe.test(v)) {
        f.add(
          `${at}.${field}`,
          "cross-env-binding",
          `${JSON.stringify(v)} is not a ${env} name: a ${env} binding reaches only polyphony-<name>-${env}`,
        );
        continue;
      }
      refs.push({ env, path: `${at}.${field}`, value: v });
    }
    // A Worker's own copy of its data goes to the `backup` Worker alone, which binds nothing else (OPS-0005, D-396).
    const isCopy = kind === "services" && component === "backup" && b.entrypoint === BACKUP_ENTRYPOINT;
    if (kind === "services" && !isCopy && (component === "backup" || b.entrypoint === BACKUP_ENTRYPOINT)) {
      f.add(`${at}.entrypoint`, "backup-entrypoint", `${component} binds ${b.service}'s ${JSON.stringify(b.entrypoint)}: only backup may bind a ${BACKUP_ENTRYPOINT} entrypoint, and it binds no other`);
    }
    // Only Cadence may call a Motif (TON-0005, security line 3): any other Worker binding a motif-* Worker is refused, at every level.
    if (kind === "services" && component !== "cadence" && !isCopy && typeof b.service === "string" && b.service.startsWith("polyphony-motif-")) {
      f.add(`${at}.service`, "motif-binder", `${component} binds ${b.service}: only cadence may hold a service binding to a Motif`);
    }
    // FU-977 (D-398): the safety log is Fermata's alone, so no other Worker binds its bucket, at any level.
    if (kind === "r2_buckets" && component !== "fermata" && b.bucket_name === `polyphony-fermata-${env}`) {
      f.add(`${at}.bucket_name`, "safety-log-binder", `${component} binds ${b.bucket_name}: only fermata may bind the bucket that holds its safety log`);
    }
    // CAD-0008 (D-433): switching a Motif is the Owner's command alone, so no Worker holds a way to it, Cadence included.
    if (kind === "services" && b.entrypoint === OWNER_SWITCH_ENTRYPOINT) {
      f.add(`${at}.entrypoint`, "owner-switch", `${component} binds ${b.service}'s ${OWNER_SWITCH_ENTRYPOINT}: no Worker may; only the Owner's command reaches it`);
    }
    // FER-0013 (D-426): the Owner's browser session is asked about by Cadence alone, so no other Worker can open or use a Confirmation.
    if (kind === "services" && component !== "cadence" && b.entrypoint === OWNER_PAGES_ENTRYPOINT) {
      f.add(`${at}.entrypoint`, "owner-pages-binder", `${component} binds ${b.service}'s ${OWNER_PAGES_ENTRYPOINT}: only cadence may`);
    }
    // CAD-0006 (security 3): no Worker reaches another Worker's Durable Object, so nothing but Cadence's own code reaches its registry.
    if (kind === "durable_objects" && has(b, "script_name")) {
      f.add(`${at}.script_name`, "do-script-name", `${JSON.stringify(b.script_name)}: a Durable Object binding never names another Worker; a Worker binds only its own classes`);
    }
    // D-18 (CAD-0005): Echo is staging's test Motif and never serves production, so no production Worker may bind it.
    if (kind === "services" && env === "production" && b.service === "polyphony-motif-echo-production") {
      f.add(`${at}.service`, "no-echo-in-production", `${component} binds ${b.service}: Echo serves local and staging only (D-18), so env.production binds no Echo`);
    }
    if (kind === "services" && has(b, "entrypoint")) {
      if (typeof b.entrypoint !== "string" || !ENTRYPOINT_RE.test(b.entrypoint)) {
        f.add(`${at}.entrypoint`, "service-entrypoint", `${JSON.stringify(b.entrypoint)} is not an entrypoint class name (${ENTRYPOINT_RE.source})`);
      }
    }
  });
}

function checkRoutes(component, env, level, prefix, f) {
  const path = `${prefix}routes`;
  const routes = has(level, "routes") ? level.routes : [];
  if (!Array.isArray(routes)) {
    f.add(path, "route-shape", "routes must be a list");
    return;
  }
  const got = [];
  const want = routeTemplateFor(component, env);
  routes.forEach((r, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(r)) {
      f.add(at, "route-shape", `${JSON.stringify(r)}: a route is { pattern, zone_name } and nothing else`);
      return;
    }
    const extra = Object.keys(r).filter((k) => k !== "pattern" && k !== "zone_name");
    if (extra.length > 0) {
      f.add(at, "route-shape", `a route is { pattern, zone_name } and nothing else; refused: ${extra.join(", ")}`);
    }
    if (typeof r.pattern !== "string" || typeof r.zone_name !== "string") {
      f.add(at, "route-shape", "a route needs a string pattern and a string zone_name");
      return;
    }
    if (!r.pattern.startsWith(`${HOST_PLACEHOLDER}/`) || r.zone_name !== ZONE_PLACEHOLDER) {
      f.add(
        at,
        "route-host-placeholder",
        `${r.pattern} (zone ${r.zone_name}): hosts and zones are deploy config, never in the repo; write ${HOST_PLACEHOLDER}/<path> and ${ZONE_PLACEHOLDER} (D-104)`,
      );
    }
    if (isWholeHost(r.pattern) && !(want.ok && want.value.some((w) => w.pattern === r.pattern))) {
      f.add(at, "whole-host-route", `${r.pattern} takes the whole host; only the route table's catch-all row may (D-425)`);
    }
    got.push(`${r.pattern} (zone ${r.zone_name})`);
  });
  if (!want.ok) {
    f.add(path, "route-table", want.reason);
    return;
  }
  const expected = want.value.map((r) => `${r.pattern} (zone ${r.zone_name})`);
  const remaining = [...got];
  for (const e of expected) {
    const i = remaining.indexOf(e);
    if (i < 0) {
      f.add(path, "route-table", `missing ${e}: ${env}'s routes must equal the route table's for ${component}`);
    } else {
      remaining.splice(i, 1);
    }
  }
  for (const r of remaining) {
    f.add(
      path,
      "route-table",
      expected.length === 0
        ? `${r} is not in the route table: ${component} has no routes (Motifs have no public route, D-02)`
        : `${r} is not in the route table for ${component} in ${env}`,
    );
  }
}

function checkObservability(v, path, f) {
  if (!isObject(v)) {
    f.add(path, "bad-value", "must be an object");
    return;
  }
  for (const k of Object.keys(v)) {
    if (!OBSERVABILITY_KEYS.has(k)) f.add(`${path}.${k}`, "unknown-key", `${k} is not in the conventions; add it to ${README} with a rule and a test`);
  }
  for (const [sub, keys] of [["logs", OBSERVABILITY_LOGS_KEYS], ["issues", OBSERVABILITY_ISSUES_KEYS]]) {
    if (!has(v, sub)) continue;
    if (!isObject(v[sub])) {
      f.add(`${path}.${sub}`, "bad-value", "must be an object");
      continue;
    }
    for (const k of Object.keys(v[sub])) {
      if (!keys.has(k)) f.add(`${path}.${sub}.${k}`, "unknown-key", `${k} is not in the conventions; add it to ${README} with a rule and a test`);
    }
  }
}

/** Whether `v` is exactly the pinned value: the same keys, nothing more, at every depth. */
function sameValue(v, want) {
  if (!isObject(want)) return v === want;
  if (!isObject(v)) return false;
  const keys = Object.keys(want);
  return Object.keys(v).length === keys.length && keys.every((k) => has(v, k) && sameValue(v[k], want[k]));
}

function checkMigrations(v, path, f) {
  if (!Array.isArray(v)) {
    f.add(path, "bad-value", "must be a list");
    return;
  }
  v.forEach((m, i) => {
    if (!isObject(m)) {
      f.add(`${path}[${i}]`, "bad-value", "must be an object");
      return;
    }
    for (const k of Object.keys(m)) {
      if (!MIGRATION_KEYS.has(k)) f.add(`${path}[${i}].${k}`, "unknown-key", `${k} is not in the conventions; add it to ${README} with a rule and a test`);
    }
  });
}

// A Durable Object class declared in exports (CAD-0006, D-390): only
// SQLite-backed Durable Objects, and nothing else an exports entry can be.
const DO_EXPORT_KEYS = new Set(["type", "storage"]);

function checkExportsShape(v, path, f) {
  if (!isObject(v)) {
    f.add(path, "do-exports", "exports must be a map of class name to { type, storage }");
    return;
  }
  for (const [cls, e] of Object.entries(v)) {
    const at = `${path}.${cls}`;
    if (!ENTRYPOINT_RE.test(cls)) f.add(at, "do-exports", `${JSON.stringify(cls)} is not a class name (${ENTRYPOINT_RE.source})`);
    if (!isObject(e)) {
      f.add(at, "do-exports", "an exports entry is { type, storage }");
      continue;
    }
    for (const k of Object.keys(e)) {
      if (!DO_EXPORT_KEYS.has(k)) f.add(`${at}.${k}`, "do-exports", `${k} is not allowed in an exports entry: only type and storage`);
    }
    if (e.type !== "durable-object") f.add(`${at}.type`, "do-exports", `${JSON.stringify(e.type)}: an exports entry is only a durable-object`);
    if (e.storage !== "sqlite") f.add(`${at}.storage`, "do-exports", `${JSON.stringify(e.storage)}: a Durable Object's storage is sqlite (new key-value-backed namespaces are refused)`);
  }
}

/** A JSON spelling of `v` with object keys sorted, for comparing maps. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/**
 * Environments inherit a top-level exports map, so each level writes the
 * same one; each class is one the Worker binds itself (no script_name);
 * and exports never sits beside migrations, which Wrangler refuses.
 */
function checkExportsAcrossLevels(levels, f) {
  const prefix = (l) => (l === "local" ? "" : `env.${l}.`);
  const declared = Object.keys(levels).filter((l) => has(levels[l], "exports"));
  if (declared.length === 0) return;
  const want = has(levels.local, "exports") ? levels.local.exports : levels[declared[0]].exports;
  for (const [l, level] of Object.entries(levels)) {
    if (!has(level, "exports")) {
      f.add(`${prefix(l)}exports`, "do-exports", `${prefix(l)}exports is missing: every level writes the same exports map (an environment would otherwise inherit it unchecked)`);
    } else if (canonical(level.exports) !== canonical(want)) {
      f.add(`${prefix(l)}exports`, "do-exports", `${prefix(l)}exports differs from the top level's: every level writes the same exports map`);
    }
    if (has(level, "exports") && has(level, "migrations")) {
      f.add(`${prefix(l)}migrations`, "do-exports", "exports and migrations can't both declare Durable Objects: use exports alone");
    }
  }
  const bound = new Set();
  for (const level of Object.values(levels)) {
    const list = isObject(level.durable_objects) && Array.isArray(level.durable_objects.bindings) ? level.durable_objects.bindings : [];
    for (const b of list) if (isObject(b) && !has(b, "script_name") && typeof b.class_name === "string") bound.add(b.class_name);
  }
  if (isObject(want)) {
    for (const cls of Object.keys(want)) {
      if (!bound.has(cls)) f.add(`exports.${cls}`, "do-exports", `${cls} is in exports but no level binds it in durable_objects: declare only this Worker's own bound classes`);
    }
  }
}

/** The assets directory, relative and inside the Worker's own folder (not the folder itself), or null. */
export function assetsDirectoryInside(directory) {
  if (typeof directory !== "string" || directory === "" || directory.startsWith("/") || directory.includes("\\")) return null;
  const parts = [];
  for (const p of directory.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(p);
  }
  return parts.length === 0 ? null : parts.join("/");
}

// Workers AI (OVT-0007, D-387): { binding } and nothing else, bound only in
// staging and production. Wrangler's ai binding always calls Cloudflare and
// bills, even in wrangler dev, so the local level never has one (D-13); local
// dev and tests pass a fake model service as AI instead. checkWorker exempts
// exactly this binding, missing at local, from the same-bindings rule.
function checkAi(top, v, path, f, bindingNames) {
  if (top) f.add(path, "ai-local", "the top level is local and never binds ai: Workers AI bills even in wrangler dev, so only staging and production bind it, and local dev and tests pass a fake AI (D-387, D-13)");
  if (!isObject(v)) {
    f.add(path, "ai-shape", "ai must be an object: { binding }");
    return;
  }
  for (const k of Object.keys(v)) {
    if (k !== "binding") f.add(`${path}.${k}`, "ai-shape", `${k} is not allowed: an ai binding is { binding } only (D-387)`);
  }
  if (typeof v.binding !== "string" || v.binding === "") f.add(`${path}.binding`, "ai-shape", "the ai block needs a binding name");
  else bindingNames.add(`ai:${v.binding}`);
}

function checkAssets(v, path, f, bindingNames) {
  if (!isObject(v)) {
    f.add(path, "assets-shape", "assets must be an object: { directory, binding, run_worker_first, html_handling, not_found_handling }");
    return;
  }
  for (const k of Object.keys(v)) {
    if (has(REFUSED, k)) f.add(`${path}.${k}`, "refused-key", `${k} is refused: ${REFUSED[k]}`);
    else if (!ASSETS_KEYS.has(k)) f.add(`${path}.${k}`, "unknown-key", `${k} is not in the conventions; add it to ${README} with a rule and a test`);
  }
  if (assetsDirectoryInside(v.directory) === null) {
    f.add(`${path}.directory`, "assets-directory", `${JSON.stringify(v.directory)}: the assets directory is a relative path to a folder inside the Worker's own, never the Worker's folder itself`);
  }
  if (typeof v.binding !== "string" || v.binding === "") {
    f.add(`${path}.binding`, "assets-shape", "the assets block needs a binding name, so only the Worker reaches the files");
  } else {
    bindingNames.add(`assets:${v.binding}`);
  }
  for (const [k, want] of Object.entries(ASSETS_REQUIRED)) {
    if (v[k] !== want) {
      f.add(`${path}.${k}`, "assets-setting", `${k} must be written as ${JSON.stringify(want)}: every request reaches the Worker first, so its one headers module answers everything (D-86)`);
    }
  }
}

/** The deploy config that fills a Rate Limiting binding's numbers in env, or undefined. */
export function ratelimitFill(component, name, env) {
  const key = `${component}:${name}`;
  const fill = has(RATELIMIT_FILLS, key) ? RATELIMIT_FILLS[key] : undefined;
  return fill !== undefined && fill.envs.includes(env) ? fill : undefined;
}

/** Whether `v` is a literal Rate Limiting `simple`: exactly { limit, period }, a positive whole limit and an allowed period. */
function isSimpleLimit(v) {
  return (
    isObject(v) &&
    Object.keys(v).sort().join() === "limit,period" &&
    Number.isSafeInteger(v.limit) &&
    v.limit > 0 &&
    RATE_LIMIT_PERIODS.includes(v.period)
  );
}

function checkSendEmail(env, list, path, f, bindingNames) {
  if (!Array.isArray(list)) {
    f.add(path, "send-email-shape", "send_email must be a list of { name, allowed_sender_addresses }");
    return;
  }
  list.forEach((b, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(b)) {
      f.add(at, "send-email-shape", "a send_email binding is { name, allowed_sender_addresses }");
      return;
    }
    for (const k of Object.keys(b)) {
      if (has(REFUSED, k)) f.add(`${at}.${k}`, "refused-key", `${k} is refused: ${REFUSED[k]}`);
      else if (!SEND_EMAIL_KEYS.has(k)) f.add(`${at}.${k}`, "send-email-shape", `${k} is not allowed: a send_email binding is { name, allowed_sender_addresses }`);
    }
    if (typeof b.name !== "string" || b.name === "") f.add(`${at}.name`, "send-email-shape", "the binding needs a name");
    else bindingNames.add(`send_email:${b.name}`);
    const senders = b.allowed_sender_addresses;
    if (!Array.isArray(senders) || senders.length !== 1 || typeof senders[0] !== "string") {
      f.add(`${at}.allowed_sender_addresses`, "send-email-shape", "allowed_sender_addresses is written out with exactly one address: the binding sends from nothing else");
      return;
    }
    if (env === "local" ? !LOCAL_SENDER_RE.test(senders[0]) : senders[0] !== SIGN_IN_SENDER_PLACEHOLDER) {
      f.add(
        `${at}.allowed_sender_addresses[0]`,
        "send-email-sender",
        env === "local" ? "the top level's sender is on a .test domain (local never sends real mail)" : `in ${env} the sender is exactly ${SIGN_IN_SENDER_PLACEHOLDER}, which the deploy fills (D-104)`,
      );
    }
  });
}

/** One cron field: digits, *, and the , - / that join them. */
const CRON_FIELD = /^[0-9*][0-9*,/-]*$/;
/** The most Cron Triggers one level may hold. */
const MAX_CRONS = 3;

/** triggers is { crons: [...] }: one to three five-field UTC cron expressions, nothing else (FER-0007 PR 4b, D-331). */
function checkTriggers(triggers, path, f) {
  if (!isObject(triggers) || Object.keys(triggers).some((k) => k !== "crons")) {
    f.add(path, "cron-shape", "triggers is { crons: [...] } and nothing else");
    return;
  }
  const crons = triggers.crons;
  if (!Array.isArray(crons) || crons.length < 1 || crons.length > MAX_CRONS) {
    f.add(`${path}.crons`, "cron-shape", `crons is a list of 1 to ${MAX_CRONS} cron expressions`);
    return;
  }
  crons.forEach((c, i) => {
    const fields = typeof c === "string" ? c.split(" ") : [];
    if (fields.length !== 5 || !fields.every((x) => CRON_FIELD.test(x))) f.add(`${path}.crons[${i}]`, "cron-shape", `${JSON.stringify(c)}: a cron is five fields (minute hour day month weekday) of digits and * , - /`);
  });
}

/**
 * Cadence's probe run (CAD-0006, D-390): its one Cron Trigger, every minute,
 * the same list at every level. Testkit's MAX_PROBE_TIMEOUT_MS is half this
 * period, so a probe run ends before the next starts.
 */
export const REGISTRY_CRONS = Object.freeze(["* * * * *"]);

/** Cadence writes REGISTRY_CRONS, exactly, at every level: an environment without it would never probe (D-390). */
function checkRegistryCron(component, levels, f) {
  if (component !== "cadence") return;
  const want = canonical({ crons: REGISTRY_CRONS });
  for (const [l, level] of Object.entries(levels)) {
    const path = `${l === "local" ? "" : `env.${l}.`}triggers`;
    if (!has(level, "triggers")) f.add(path, "registry-cron", `${path} is missing: Cadence's probe run is ${JSON.stringify({ crons: REGISTRY_CRONS })} at every level`);
    else if (canonical(level.triggers) !== want) f.add(path, "registry-cron", `${path} must be exactly ${JSON.stringify({ crons: REGISTRY_CRONS })}, the same at every level (the probe timeout's cap is half this period)`);
  }
}

function checkRatelimits(component, env, list, path, f, bindingNames, namespaces) {
  if (!Array.isArray(list)) {
    f.add(path, "ratelimit-shape", "ratelimits must be a list of { name, namespace_id, simple }");
    return;
  }
  list.forEach((b, i) => {
    const at = `${path}[${i}]`;
    if (!isObject(b)) {
      f.add(at, "ratelimit-shape", "a Rate Limiting binding is { name, namespace_id, simple }");
      return;
    }
    for (const k of Object.keys(b)) {
      if (has(REFUSED, k)) f.add(`${at}.${k}`, "refused-key", `${k} is refused: ${REFUSED[k]}`);
      else if (!RATELIMIT_KEYS.has(k)) f.add(`${at}.${k}`, "ratelimit-shape", `${k} is not allowed: a Rate Limiting binding is { name, namespace_id, simple }`);
    }
    if (typeof b.name !== "string" || b.name === "") f.add(`${at}.name`, "ratelimit-shape", "the binding needs a name");
    else bindingNames.add(`ratelimits:${b.name}`);
    if (typeof b.namespace_id !== "string" || !NAMESPACE_ID_RE.test(b.namespace_id)) {
      f.add(`${at}.namespace_id`, "ratelimit-shape", `${JSON.stringify(b.namespace_id)}: namespace_id is a positive integer written as a string`);
    } else {
      namespaces.push({ env, path: `${at}.namespace_id`, value: b.namespace_id });
    }
    const simple = b.simple;
    if (env === "local") {
      if (!isSimpleLimit(simple)) f.add(`${at}.simple`, "ratelimit-shape", `the top level's simple is { limit, period }: a positive whole limit, period ${RATE_LIMIT_PERIODS.join(" or ")}`);
      return;
    }
    const fill = typeof b.name === "string" ? ratelimitFill(component, b.name, env) : undefined;
    if (fill === undefined) {
      f.add(`${at}`, "ratelimit-placeholder", `${component}'s ${JSON.stringify(b.name)} has no deploy config to fill its numbers in ${env}: add it to RATELIMIT_FILLS with its placeholder (D-06)`);
    }
    if (canonical(simple) !== canonical(UNFILLED_LIMIT)) {
      f.add(`${at}.simple`, "ratelimit-placeholder", `${canonical(simple)}: in ${env} a limit's numbers are deploy config (D-06), so simple is exactly ${canonical(UNFILLED_LIMIT)}, which the deploy fills`);
    }
  });
}

function checkLevel(component, env, level, f, refs, namespaces) {
  const top = env === "local";
  const prefix = top ? "" : `env.${env}.`;
  checkKeys(level, top ? TOP_KEYS : ENV_KEYS, prefix, f);

  const expectedName = workerName(component, env);
  if (expectedName.ok && level.name !== expectedName.value) {
    const why = !top && !has(level, "name") ? ` (without it the env deploys as polyphony-${component}-local-${env})` : "";
    f.add(`${prefix}name`, "worker-name", `${prefix}name must be "${expectedName.value}"${why}`);
  }
  if (level.workers_dev !== false) {
    f.add(`${prefix}workers_dev`, "workers-dev", "workers_dev must be written as false: the routed host is the only way in");
  }
  if (level.preview_urls !== false) {
    f.add(`${prefix}preview_urls`, "preview-urls", "preview_urls must be written as false (left out, Wrangler keeps the remote setting)");
  }
  const vars = has(level, "vars") ? level.vars : undefined;
  if (!isObject(vars) || vars.POLYPHONY_ENVIRONMENT !== env) {
    f.add(`${prefix}vars.POLYPHONY_ENVIRONMENT`, "environment-var", `${prefix}vars.POLYPHONY_ENVIRONMENT must be "${env}"`);
  }
  // FUG-0019: without it Fugue makes no links and its question before publishing leaves out the draft code, in silence.
  if (component === "motif-fugue" && env !== "local" && (!isObject(vars) || vars.SITE_ORIGIN !== SITE_ORIGIN_PLACEHOLDER)) {
    f.add(`${prefix}vars.SITE_ORIGIN`, "site-origin", `${prefix}vars.SITE_ORIGIN must be ${SITE_ORIGIN_PLACEHOLDER}: where the Owner reads a draft, and the host the question before publishing names (D-463)`);
  }
  if (isObject(vars)) {
    for (const [k, v] of Object.entries(vars)) {
      if (env === "production" && holdsTurnstileTestKey(v)) {
        // D-267: by value, never by name, so a test key under any name is caught.
        f.add(`${prefix}vars.${k}`, "turnstile-test-key", "a Turnstile test key always passes, so production never holds one (D-267); production's sitekey and secret come from its own widget");
      }
      if (typeof v !== "string" || !v.includes("{{")) continue;
      const envs = has(VAR_PLACEHOLDERS, v) ? VAR_PLACEHOLDERS[v] : undefined;
      if (envs === undefined) {
        f.add(`${prefix}vars.${k}`, "var-placeholder", `${JSON.stringify(v)} is not a placeholder the deploy fills; a var holds a value or exactly one of ${Object.keys(VAR_PLACEHOLDERS).join(", ")}`);
      } else if (!envs.includes(env)) {
        f.add(`${prefix}vars.${k}`, "var-placeholder", `${v} is filled only in ${envs.join(" and ")}, not ${env}`);
      }
    }
  }
  if (env === "production" && NEVER_PRODUCTION.includes(component)) {
    // D-280: a never-production component has no way in on production and
    // nothing the deploy would fill there.
    if (has(level, "routes") && !(Array.isArray(level.routes) && level.routes.length === 0)) {
      f.add(`${prefix}routes`, "never-production", `${component} never deploys to production (D-280): env.production has no routes`);
    }
    if (isObject(vars)) {
      for (const [k, v] of Object.entries(vars)) {
        if (typeof v === "string" && v.includes("{{")) f.add(`${prefix}vars.${k}`, "never-production", `${component} never deploys to production (D-280): env.production holds no placeholder`);
      }
    }
  }
  if (top) {
    if (has(level, "routes") && !(Array.isArray(level.routes) && level.routes.length === 0)) {
      f.add("routes", "local-routes", "the top level is local and has no routes");
    }
  } else {
    checkRoutes(component, env, level, prefix, f);
  }
  if (has(level, "observability")) checkObservability(level.observability, `${prefix}observability`, f);
  if (!top && !(has(level, "observability") && sameValue(level.observability, OBSERVABILITY))) {
    f.add(`${prefix}observability`, "observability", `${prefix}observability must be written as ${JSON.stringify(OBSERVABILITY)}: logs on, no invocation logs, Issues on (D-305, D-306)`);
  }
  if (has(level, "migrations")) checkMigrations(level.migrations, `${prefix}migrations`, f);
  if (has(level, "exports")) checkExportsShape(level.exports, `${prefix}exports`, f);

  const bindingNames = new Set();
  if (has(level, "assets")) checkAssets(level.assets, `${prefix}assets`, f, bindingNames);
  if (has(level, "ratelimits")) checkRatelimits(component, env, level.ratelimits, `${prefix}ratelimits`, f, bindingNames, namespaces);
  if (has(level, "send_email")) checkSendEmail(env, level.send_email, `${prefix}send_email`, f, bindingNames);
  if (has(level, "ai")) checkAi(top, level.ai, `${prefix}ai`, f, bindingNames);
  if (has(level, "triggers")) checkTriggers(level.triggers, `${prefix}triggers`, f);
  for (const [kind, spec] of Object.entries(LIST_KINDS)) {
    if (has(level, kind)) checkBindingList(component, env, level[kind], `${prefix}${kind}`, spec, kind, f, refs, bindingNames);
  }
  for (const [kind, { list, spec }] of Object.entries(NESTED_KINDS)) {
    if (!has(level, kind)) continue;
    const v = level[kind];
    if (!isObject(v)) {
      f.add(`${prefix}${kind}`, "bad-value", "must be an object");
      continue;
    }
    for (const k of Object.keys(v)) {
      if (k !== list) f.add(`${prefix}${kind}.${k}`, "unknown-key", `${k} is not in the conventions; add it to ${README} with a rule and a test`);
    }
    if (has(v, list)) checkBindingList(component, env, v[list], `${prefix}${kind}.${list}`, spec, kind, f, refs, bindingNames);
  }
  return bindingNames;
}

/** Echo serves local and staging only (D-18), so it is always staging-only, listed or not. */
const ALWAYS_STAGING_ONLY = Object.freeze(["motif-echo"]);

/**
 * Whether a level's binding b (as `services:<NAME>`) is a service binding to
 * a staging-only Worker: `polyphony-<component>-<env>` for Echo (D-18) or a
 * component on staging-only.json (REP-0007: a Motif on staging before
 * production).
 */
function isStagingOnlyBinding(level, b, env, stagingOnly) {
  const services = isObject(level) && Array.isArray(level.services) ? level.services : [];
  const names = [...ALWAYS_STAGING_ONLY, ...stagingOnly].map((c) => `polyphony-${c}-${env}`);
  return services.some((s) => isObject(s) && `services:${s.binding}` === b && names.includes(s.service));
}

/**
 * The rules over one Worker's wrangler.jsonc. stagingOnly: the components
 * development/scripts/deploy/staging-only.json keeps off production; a
 * service binding to one of them (or to Echo) is the one a production level
 * may leave out. Without the list, only Echo's may be.
 */
export function checkWorker(component, config, stagingOnly = []) {
  const f = new Findings();
  const refs = [];
  const namespaces = [];
  if (!COMPONENT_RE.test(component)) {
    f.add("", "component-name", `${JSON.stringify(component)} is not a component name (${COMPONENT_RE.source})`);
    return { findings: f.list, refs, namespaces };
  }
  if (!isObject(config)) {
    f.add("", "bad-value", "wrangler.jsonc must hold an object");
    return { findings: f.list, refs, namespaces };
  }
  const names = { local: checkLevel(component, "local", config, f, refs, namespaces) };

  const env = has(config, "env") ? config.env : undefined;
  if (env !== undefined && !isObject(env)) {
    f.add("env", "bad-value", "env must be an object");
  } else {
    const envs = env ?? {};
    for (const k of Object.keys(envs)) {
      if (!DEPLOYED_ENVIRONMENTS.includes(k)) {
        f.add(`env.${k}`, "unknown-env", `env.${k}: the only environments are staging and production (the top level is local)`);
      }
    }
    for (const e of DEPLOYED_ENVIRONMENTS) {
      if (!has(envs, e)) {
        f.add(`env.${e}`, "missing-env", `env.${e} is missing`);
      } else if (!isObject(envs[e])) {
        f.add(`env.${e}`, "bad-value", "must be an object");
      } else {
        names[e] = checkLevel(component, e, envs[e], f, refs, namespaces);
      }
    }
  }

  // With no env block (itself a finding) the top level's exports are still checked (CAD-0006 PR 1 review note 3).
  if (env === undefined || isObject(env)) {
    const levels = { local: config };
    for (const e of DEPLOYED_ENVIRONMENTS) if (isObject(env?.[e])) levels[e] = env[e];
    checkExportsAcrossLevels(levels, f);
    checkRegistryCron(component, levels, f);
  }

  // Vars aren't inherited either (PLAT-0021): a var set only at local reaches
  // no deployed Worker (launch night, Overture's site vars before FU-480).
  // Deployed levels may add their own (deploy facts); each local one must be there.
  const localVars = isObject(config.vars) ? Object.keys(config.vars) : [];
  if (isObject(env)) {
    for (const e of DEPLOYED_ENVIRONMENTS) {
      if (!isObject(env[e])) continue;
      const here = isObject(env[e].vars) ? env[e].vars : {};
      for (const v of localVars) {
        if (!has(here, v)) f.add(`env.${e}.vars`, "var-names", `vars.${v} is set at local but not in env.${e}.vars; vars aren't inherited, so the ${e} Worker would have none`);
      }
    }
  }

  // Bindings aren't inherited, so every level declares the same ones.
  const levels = Object.keys(names);
  const all = new Set(levels.flatMap((l) => [...names[l]]));
  for (const b of [...all].sort()) {
    const missing = levels.filter((l) => !names[l].has(b));
    const present = levels.filter((l) => names[l].has(b));
    // D-18 (CAD-0005): Echo's binding is the one production leaves out, since no production Echo exists;
    // so is a binding to any Worker staging-only.json keeps off production (REP-0007).
    const levelConfig = (l) => (l === "local" ? config : config.env[l]);
    if (missing.length === 1 && missing[0] === "production" && present.every((l) => isStagingOnlyBinding(levelConfig(l), b, l, stagingOnly))) continue;
    // D-387: Workers AI is bound in staging and production only, never at local (its own finding says so if it is).
    if (b.startsWith("ai:") && missing.length === 1 && missing[0] === "local") continue;
    if (missing.length > 0) {
      f.add("", "binding-names", `binding ${b} is in ${present.join(", ")} but not in ${missing.join(", ")}; every environment declares the same bindings`);
    }
  }
  return { findings: f.list, refs, namespaces };
}

/** checkWorker over every Worker, then the rules across them; stagingOnly as checkWorker's. */
export function checkAll(workers, stagingOnly = []) {
  const out = [];
  const byValue = new Map();
  const byNamespace = new Map();
  for (const { file, component, config } of workers) {
    const { findings, refs, namespaces } = checkWorker(component, config, stagingOnly);
    for (const x of findings) out.push({ file, ...x });
    for (const n of namespaces) {
      if (!byNamespace.has(n.value)) byNamespace.set(n.value, []);
      byNamespace.get(n.value).push({ file, ...n });
    }
    for (const r of refs) {
      if (!byValue.has(r.value)) byValue.set(r.value, []);
      byValue.get(r.value).push({ file, ...r });
    }
  }
  for (const [value, uses] of byValue) {
    const envs = new Set(uses.map((u) => u.env));
    if (envs.size > 1) {
      const where = uses.map((u) => `${u.env} (${u.file}: ${u.path})`).join(", ");
      out.push({
        file: uses[0].file,
        path: uses[0].path,
        rule: "shared-resource",
        message: `${JSON.stringify(value)} is used in more than one environment: ${where}`,
      });
    }
  }
  for (const [value, uses] of byNamespace) {
    if (uses.length < 2) continue;
    out.push({
      file: uses[0].file,
      path: uses[0].path,
      rule: "ratelimit-namespace",
      message: `namespace_id ${value} is used by more than one binding: ${uses.map((u) => `${u.env} (${u.file}: ${u.path})`).join(", ")}; bindings on one namespace share their counters`,
    });
  }
  return out;
}

/** Cloudflare's 5 KB per variable, read as the smaller 5,000. */
const WORKER_VARIABLE_BYTES = 5000;

/** One var with its placeholder filled ({ ok, value }), or the reason it can't be. */
function fillVar(env, k, v, hosts, facts) {
  if (typeof v !== "string" || !has(VAR_PLACEHOLDERS, v)) return { ok: true, value: v };
  if (!VAR_PLACEHOLDERS[v].includes(env)) return { ok: false, reason: `vars.${k}: ${v} is filled only in ${VAR_PLACEHOLDERS[v].join(" and ")}, not ${env}` };
  if (v === "{{mcp-url}}" || v === "{{oauth-issuer}}") {
    const url = v === "{{mcp-url}}" ? mcpResourceUrl(env, hosts) : oauthIssuerUrl(env, hosts);
    if (!url.ok) return url;
    return { ok: true, value: url.value };
  }
  if (v === SITE_ORIGIN_PLACEHOLDER) {
    const origin = siteOrigin(env, hosts);
    return origin.ok ? origin : { ok: false, reason: `vars.${k}: ${v}: ${origin.reason}` };
  }
  if (v === "{{owner-subject-id}}") {
    const id = facts?.ownerSubjectId;
    if (typeof id !== "string" || !SUBJECT_ID_RE.test(id)) return { ok: false, reason: `vars.${k}: ${v} needs POLYPHONY_OWNER_SUBJECT_ID, 43 base64url characters` };
    return { ok: true, value: id };
  }
  if (v === "{{fermata-lifetimes}}") {
    const problem = lifetimesProblem(facts?.lifetimes);
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts?.lifetimes };
  }
  if (v === SIGN_IN_SENDER_PLACEHOLDER) {
    const sender = signInSender(env, hosts);
    if (!sender.ok) return { ok: false, reason: `vars.${k}: ${sender.reason}` };
    return { ok: true, value: sender.value };
  }
  if (v === PRIVACY_HREF_PLACEHOLDER) {
    const href = privacyHref(env, hosts);
    if (!href.ok) return { ok: false, reason: `vars.${k}: ${href.reason}` };
    return { ok: true, value: href.value };
  }
  if (v === "{{mcp-server-name}}") {
    const problem = mcpServerNameProblem(facts?.serverName);
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts.serverName };
  }
  if (v === "{{fermata-turnstile-sitekey}}") {
    const problem = turnstileKeyProblem(facts?.turnstileSitekey, "production's Turnstile sitekey (the fermata_turnstile_sitekey output)");
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts.turnstileSitekey };
  }
  if (v === "{{site-name}}") {
    const name = facts?.siteName;
    if (typeof name !== "string" || name.trim() === "") return { ok: false, reason: `vars.${k}: ${v} needs POLYPHONY_SITE_NAME in the deploy config` };
    return { ok: true, value: name };
  }
  if (v === "{{owner-display-name}}") {
    const name = facts?.ownerDisplayName;
    if (typeof name !== "string" || name.trim() === "") return { ok: false, reason: `vars.${k}: ${v} needs POLYPHONY_OWNER_DISPLAY_NAME in the deploy config` };
    return { ok: true, value: name };
  }
  if (OVERTURE_SITE_PLACEHOLDERS.includes(v)) {
    const site = readOvertureSite(facts?.overtureSite, facts?.repoCounts);
    if (!site.ok) return { ok: false, reason: `vars.${k}: ${v}: ${site.reason}` };
    return { ok: true, value: overtureSiteValue(site.vars, v) };
  }
  if (v === SITE_NUMBERS_PLACEHOLDER) {
    const r = siteNumbers(facts?.repoCounts);
    return r.ok ? { ok: true, value: r.value } : { ok: false, reason: `vars.${k}: ${v}: ${r.reason}` };
  }
  if (v === OVERTURE_CHAT_PLACEHOLDER) {
    const chat = readOvertureChat(facts?.overtureChat);
    if (!chat.ok) return { ok: false, reason: `vars.${k}: ${v}: ${chat.reason}` };
    if (env !== "production") return { ok: true, value: overtureChatVar(chat.value.chat, OVERTURE_STAGING_SITEKEY) };
    const problem = turnstileKeyProblem(facts?.overtureTurnstileSitekey, "production's chat Turnstile sitekey (the overture_turnstile_sitekey output)");
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: overtureChatVar(chat.value.chat, facts.overtureTurnstileSitekey) };
  }
  if (v === "{{cadence-health-policy}}") {
    const problem = cadenceHealthPolicyProblem(facts?.healthPolicy);
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts.healthPolicy };
  }
  if (v === FUGUE_CONFIG_PLACEHOLDER) {
    const config = readFugueConfig(facts?.fugueConfig, {
      contentLicence: facts?.contentLicence,
      licenceRequestPointer: facts?.licenceRequestPointer,
      tonicFrame: facts?.tonicFrame,
      ownerDisplayName: facts?.ownerDisplayName,
      siteName: facts?.siteName,
      ownerSubjectId: facts?.ownerSubjectId,
    });
    if (!config.ok) return { ok: false, reason: `vars.${k}: ${v}: ${config.reason}` };
    return { ok: true, value: config.value };
  }
  if (v === "{{tonic-frame}}") {
    const problem = tonicFrameProblem(facts?.tonicFrame);
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts.tonicFrame };
  }
  if (v === "{{live-components}}") {
    const problem = liveComponentsProblem(facts?.liveComponents);
    if (problem !== null) return { ok: false, reason: `vars.${k}: ${v}: ${problem}` };
    return { ok: true, value: facts.liveComponents };
  }
  if (v === "{{content-licence}}" || v === "{{licence-holder}}") {
    const [name, value] = v === "{{content-licence}}" ? ["POLYPHONY_CONTENT_LICENCE", facts?.contentLicence] : ["POLYPHONY_LICENCE_HOLDER", facts?.licenceHolder];
    if (typeof value !== "string" || value.trim() === "") return { ok: false, reason: `vars.${k}: ${v} needs ${name} in the deploy config` };
    return { ok: true, value: value };
  }
  if (v === "{{fermata-sign-in-limits}}") {
    const limits = readFermataSignInLimits(facts?.signInLimits);
    if (!limits.ok) return { ok: false, reason: `vars.${k}: ${v}: ${limits.reason}` };
    return { ok: true, value: JSON.stringify({ per_email: limits.value.perEmail }) };
  }
  if (v === "{{backup-verifying-keys}}") {
    if (typeof facts?.backupVerifyingKeys !== "string" || parseVerifyingKeys(facts.backupVerifyingKeys) === null) return { ok: false, reason: `vars.${k}: ${v} needs ${VERIFYING_KEYS}, from the bootstrap (D-397)` };
    return { ok: true, value: facts.backupVerifyingKeys };
  }
  if (v === "{{backup-settings}}") {
    const recipients = typeof facts?.backupRecipients === "string" ? parseRecipients(facts.backupRecipients) : null;
    if (recipients === null) return { ok: false, reason: `vars.${k}: ${v} needs ${RECIPIENTS}, from the bootstrap (D-397)` };
    if (!COMMIT_RE.test(String(facts.commit))) return { ok: false, reason: `vars.${k}: ${v} needs GITHUB_SHA, a full commit SHA` };
    const value = JSON.stringify({ commit: facts.commit, recipients: recipients.map(({ id, recipient }) => ({ id, recipient })), resources: facts.boundResources });
    const size = Buffer.byteLength(value);
    if (size > WORKER_VARIABLE_BYTES) return { ok: false, reason: `vars.${k}: ${v} is ${size} bytes, and a Worker variable holds ${WORKER_VARIABLE_BYTES} (D-437)` };
    return { ok: true, value };
  }
  const access = facts?.access;
  if (v === "{{mail-capture-address}}") {
    if (!isCaptureAddress(access?.mailCaptureAddress, hosts?.staging?.host)) return { ok: false, reason: `vars.${k}: the fact for ${v} is missing or malformed` };
    return { ok: true, value: access.mailCaptureAddress };
  }
  if (!isObject(access)) {
    return { ok: false, reason: `vars.${k}: ${v} needs staging's Access facts (POLYPHONY_ACCESS_TEAM_DOMAIN and POLYPHONY_ACCESS_AUD, from staging's state)` };
  }
  const [value, re] =
    v === "{{access-team-domain}}" ? [access.teamDomain, ACCESS_TEAM_RE] : v === "{{access-ci-client-id}}" ? [access.ciClientId, ACCESS_CLIENT_ID_RE] : [access.aud, ACCESS_AUD_RE];
  if (typeof value !== "string" || !re.test(value)) return { ok: false, reason: `vars.${k}: the Access fact for ${v} is malformed` };
  return { ok: true, value };
}

/** A level's vars with each placeholder filled, or every reason one can't be (PLAT-0021: reason is the first). */
function fillVars(env, vars, hosts, facts) {
  const out = {};
  const reasons = [];
  for (const [k, v] of Object.entries(vars)) {
    const r = fillVar(env, k, v, hosts, facts);
    if (r.ok) out[k] = r.value;
    else reasons.push(r.reason);
  }
  return reasons.length ? { ok: false, reason: reasons[0], reasons } : { ok: true, value: out };
}

/** A D1 or KV binding with its id placeholder filled from facts.storage, or the reason it can't be. */
function fillId(component, env, kind, short, b, facts, at) {
  const field = kind === "d1_databases" ? "database_id" : "id";
  if (!isObject(b) || typeof b[field] !== "string" || !b[field].includes("{{")) return { ok: true, value: b };
  const want = idPlaceholder(component, short, env);
  if (b[field] !== want) return { ok: false, reason: `${at}.${field}: ${b[field]} is not ${component}'s ${env} placeholder; the deploy fills only ${want}` };
  // A caller with no deploy facts at all (a Worker's own repo test) gets the
  // generic refusal below, as before; the deploy always passes facts.
  if (facts === undefined) return { ok: true, value: b };
  const storage = facts.storage;
  if (!isObject(storage) || !isObject(storage[short])) {
    return { ok: false, reason: `${at}.${field}: ${want} needs the environment's storage ids (POLYPHONY_STORAGE_IDS, from OpenTofu's storage output)` };
  }
  const key = storageKey(component);
  const id = has(storage[short], key) ? storage[short][key] : undefined;
  if (typeof id !== "string" || !STORAGE_ID_RE[short].test(id)) {
    return { ok: false, reason: `${at}.${field}: ${want}: the storage ids have no well-formed ${short} id for ${key}` };
  }
  return { ok: true, value: { ...b, [field]: id } };
}

/** A Rate Limiting binding with its numbers filled from the deploy config, or the reason it can't be. */
function fillRatelimit(component, env, b, facts, at) {
  const fill = isObject(b) && typeof b.name === "string" ? ratelimitFill(component, b.name, env) : undefined;
  if (fill === undefined || canonical(b.simple) !== canonical(UNFILLED_LIMIT)) {
    return { ok: false, reason: `${at}.simple: the deploy fills only a listed binding's ${canonical(UNFILLED_LIMIT)} (D-06)` };
  }
  const limits = RATELIMIT_READERS[`${component}:${b.name}`](facts);
  if (!limits.ok) return { ok: false, reason: `${at}.simple: ${fill.placeholder}: ${limits.reason}` };
  return { ok: true, value: { ...b, simple: { limit: limits.value.limit, period: limits.value.period } } };
}

/** The Worker's generated config, or its first gap: what the guard and the Workers step refuse with. */
export function deployConfigFor(component, env, config, hosts, facts) {
  const r = deployConfigGaps(component, env, config, hosts, facts);
  return r.ok ? r : { ok: false, reason: r.reasons[0] };
}

/** The identity of each store a level binds, by binding: a D1 or KV id, or a bucket's name. */
function boundResources(level) {
  const of = (kind, field) => (Array.isArray(level[kind]) ? level[kind] : []).filter(isObject).map((b) => [b.binding, b[field]]);
  return Object.fromEntries([...of("d1_databases", "database_id"), ...of("kv_namespaces", "id"), ...of("r2_buckets", "bucket_name")]);
}

/** deployConfigFor naming every gap in the Worker (PLAT-0021): { ok: true, value } or { ok: false, reasons }. */
export function deployConfigGaps(component, env, config, hosts, facts) {
  if (!DEPLOYED_ENVIRONMENTS.includes(env)) return { ok: false, reasons: [`${env} is not deployed`] };
  if (!isObject(config) || !isObject(config.env) || !isObject(config.env[env])) {
    return { ok: false, reasons: [`the config has no env.${env}`] };
  }
  // PLAT-0021: every gap in the Worker is collected.
  const reasons = [];
  const routes = routesFor(component, env, hosts);
  if (!routes.ok) reasons.push(routes.reason);
  const top = { ...config };
  delete top.env;
  const level = { ...config.env[env] };
  if (routes.ok && (routes.value.length > 0 || has(level, "routes"))) level.routes = routes.value;
  for (const [kind, short] of Object.entries(ID_KINDS)) {
    if (!Array.isArray(level[kind])) continue;
    const filled = [];
    for (const [i, b] of level[kind].entries()) {
      const id = fillId(component, env, kind, short, b, facts, `env.${env}.${kind}[${i}]`);
      if (!id.ok) reasons.push(id.reason);
      filled.push(id.ok ? id.value : b);
    }
    level[kind] = filled;
  }
  // After the ids, because {{backup-settings}} names each bound store by its own.
  if (isObject(level.vars)) {
    const vars = fillVars(env, level.vars, hosts, facts === undefined ? undefined : { ...facts, boundResources: boundResources(level) });
    if (vars.ok) level.vars = vars.value;
    else reasons.push(...vars.reasons);
  }
  if (Array.isArray(level.send_email)) {
    const sender = signInSender(env, hosts);
    const filled = [];
    for (const b of level.send_email) {
      const uses = isObject(b) && Array.isArray(b.allowed_sender_addresses) && b.allowed_sender_addresses.includes(SIGN_IN_SENDER_PLACEHOLDER);
      if (uses && !sender.ok) {
        reasons.push(`env.${env}.send_email: ${sender.reason}`);
        filled.push(b);
        continue;
      }
      filled.push(uses ? { ...b, allowed_sender_addresses: b.allowed_sender_addresses.map((a) => (a === SIGN_IN_SENDER_PLACEHOLDER ? sender.value : a)) } : b);
    }
    level.send_email = filled;
  }
  if (Array.isArray(level.ratelimits)) {
    const filled = [];
    for (const [i, b] of level.ratelimits.entries()) {
      const r = fillRatelimit(component, env, b, facts, `env.${env}.ratelimits[${i}]`);
      if (!r.ok) reasons.push(r.reason);
      filled.push(r.ok ? r.value : b);
    }
    level.ratelimits = filled;
  }
  if (reasons.length) return { ok: false, reasons };
  const out = { ...top, env: { [env]: level } };
  if (JSON.stringify(out).includes("{{")) {
    return { ok: false, reasons: ["a placeholder is left in the generated config"] };
  }
  return { ok: true, value: out };
}

/**
 * The config for every command that isn't an upload (D-428): the filled one,
 * with each private var back to its placeholder's text and each Rate Limiting
 * binding back to UNFILLED_LIMIT. checked is the Worker's own config, which
 * says what each var was filled from.
 */
export function standInConfig(env, checked, filled) {
  const level = { ...filled.env[env] };
  const isPrivate = (v) => typeof v === "string" && v.includes("{{") && !PUBLIC_PLACEHOLDERS.includes(v);
  if (isObject(level.vars)) level.vars = Object.fromEntries(Object.entries(level.vars).map(([k, v]) => [k, isPrivate(checked.env[env].vars[k]) ? checked.env[env].vars[k] : v]));
  if (Array.isArray(level.ratelimits)) level.ratelimits = level.ratelimits.map((b) => ({ ...b, simple: { ...UNFILLED_LIMIT } }));
  return { ...filled, env: { [env]: level } };
}
