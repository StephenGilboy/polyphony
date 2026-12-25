// The wrangler guard's plan (INFRA-0003; D-46, D-47). Pure: decides whether
// a wrangler call may run and builds the exact argument list it runs with.
//
// planWranglerCall(argv, processEnv, { workerDir })
//   -> { ok: true, env, args, configPath, command, holds, hosts, access } | { ok: false, reason }
//   holds: "upload" or "secrets" when Wrangler's own text must not be printed (D-428)
//
// Only the commands below, each with its own flag allowlist, and always
// exactly one --env staging|production, and a complete deploy config in the
// process environment (D-104: hosts and the Owner's identity; nothing falls
// back to a default). The guard adds --config (the config it generates from
// the checked file for that env, at configPath), turns automatic provisioning
// off and adds --strict to deploy. Any flag that would override the checked
// config is refused. On staging, the Access facts the deploy read from
// staging's state (POLYPHONY_ACCESS_TEAM_DOMAIN, POLYPHONY_ACCESS_AUD) come
// back as `access`, both or neither, for the {{access-*}} vars (CAD-0002),
// with CI's token's client id (POLYPHONY_ACCESS_CI_CLIENT_ID, D-280) and the
// capture address (POLYPHONY_MAIL_CAPTURE_ADDRESS, INFRA-0007) when the deploy
// read them; production never reads them.
//
// For Fermata's placeholders (FER-0004) the plan also carries the Owner's
// SubjectId (from the deploy config), the lifetimes value
// (POLYPHONY_FERMATA_LIFETIMES), the sign-in limits
// (POLYPHONY_FERMATA_SIGN_IN_LIMITS, FER-0003 PR 3b) and the environment's storage ids by
// component (POLYPHONY_STORAGE_IDS, JSON from OpenTofu's storage output);
// the rules refuse a config whose placeholder needs one that is missing.
// `d1 execute` reaches remote D1 with one --command only, for the deploy's
// storage check.

import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { DEPLOYED_ENVIRONMENTS, NEVER_PRODUCTION, readDeployConfig } from "../../../../edge/packages/testkit/src/environments.ts";
import { RECIPIENTS, VERIFYING_KEYS } from "../../backup/lib/recovery-keys.mjs";
import { ACCESS_AUD_RE, ACCESS_CLIENT_ID_RE, ACCESS_TEAM_RE, LIVE_COMPONENTS_VAR, MCP_SERVER_NAME_VAR } from "./rules.mjs";

export const ACCESS_VARS = { teamDomain: "POLYPHONY_ACCESS_TEAM_DOMAIN", aud: "POLYPHONY_ACCESS_AUD", ciClientId: "POLYPHONY_ACCESS_CI_CLIENT_ID", mailCaptureAddress: "POLYPHONY_MAIL_CAPTURE_ADDRESS" };

/**
 * Staging's Access facts from the process environment: undefined when none is
 * set, else the team domain and audience both, well formed, and CI's client
 * id when it is set (well formed; never without the other two).
 */
export function accessFactsFrom(processEnv) {
  const team = processEnv?.[ACCESS_VARS.teamDomain];
  const aud = processEnv?.[ACCESS_VARS.aud];
  const ci = processEnv?.[ACCESS_VARS.ciClientId];
  const mail = processEnv?.[ACCESS_VARS.mailCaptureAddress];
  const unset = (v) => v === undefined || v === "";
  if (unset(team) && unset(aud) && unset(ci) && unset(mail)) return { ok: true, value: undefined };
  if (typeof team !== "string" || !ACCESS_TEAM_RE.test(team)) return refuse(`${ACCESS_VARS.teamDomain} is missing or not an Access team domain (https://<team domain>)`);
  if (typeof aud !== "string" || !ACCESS_AUD_RE.test(aud)) return refuse(`${ACCESS_VARS.aud} is missing or not an Access audience tag`);
  // The capture address is checked against staging's host where it is filled
  // (rules.mjs); here it only rides along, as a string.
  const extra = unset(mail) ? {} : { mailCaptureAddress: String(mail) };
  if (unset(ci)) return { ok: true, value: { teamDomain: team, aud, ...extra } };
  if (typeof ci !== "string" || !ACCESS_CLIENT_ID_RE.test(ci)) return refuse(`${ACCESS_VARS.ciClientId} is not an Access service token client id`);
  return { ok: true, value: { teamDomain: team, aud, ciClientId: ci, ...extra } };
}

/** Where the guard writes the generated config: beside wrangler.jsonc, so relative paths resolve the same. */
export function generatedConfigPath(workerDir, env) {
  return join(workerDir, `wrangler.deploy.${env}.json`);
}

// The provisioning off-switch, as the 2025-10-24 changelog spells it. The
// first Worker story pins this against its installed wrangler's --help.
export const PROVISIONING_OFF = ["--no-x-provision", "--no-x-auto-create"];

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VERSION = /^[A-Za-z0-9-]+$/;
const VERSION_SPEC = /^[A-Za-z0-9-]+(@[0-9]{1,3}(\.[0-9]+)?%?)?$/;
const FILE = /^[A-Za-z0-9_./][A-Za-z0-9_./-]*$/;

// `holds`: Wrangler's text about this command is never printed, because the
// command is given private values (D-428): an upload's settings, or a
// Worker's secrets. A dry run uploads nothing and is given stand-ins.
const COMMANDS = [
  { words: ["deploy"], holds: "upload", flags: { tag: "value", message: "value", "dry-run": "bool" }, positionals: [], strict: true },
  { words: ["versions", "upload"], holds: "upload", flags: { tag: "value", message: "value", "dry-run": "bool" }, positionals: [] },
  {
    words: ["versions", "deploy"],
    flags: { "version-id": "value", percentage: "value", message: "value", yes: "bool", y: "bool" },
    positionals: [VERSION_SPEC, VERSION_SPEC],
  },
  { words: ["secret", "put"], holds: "secrets", flags: {}, positionals: [IDENT] },
  { words: ["secret", "bulk"], holds: "secrets", flags: {}, positionals: [FILE] },
  { words: ["secret", "delete"], flags: {}, positionals: [IDENT] },
  { words: ["secret", "list"], flags: { format: "value" }, positionals: [] },
  {
    words: ["tail"],
    flags: { format: "value", status: "value", method: "value", search: "value", "sampling-rate": "value" },
    positionals: [],
    positionalReason: "tail takes no Worker name: the guard tails the checked Worker of the chosen environment",
  },
  { words: ["rollback"], flags: { message: "value", yes: "bool", y: "bool" }, positionals: [VERSION] },
  { words: ["d1", "migrations", "apply"], flags: { remote: "bool", local: "bool" }, positionals: [IDENT] },
  { words: ["d1", "execute"], flags: { remote: "bool", json: "bool", command: "value" }, positionals: [IDENT], requires: ["command"] },
];

// Flags refused whatever the command, with why.
const OVERRIDES = {
  config: "the guard passes the checked wrangler.jsonc itself",
  c: "the guard passes the checked wrangler.jsonc itself",
  cwd: "the guard chooses where wrangler runs",
  name: "the Worker's name comes from the checked config",
  route: "routes come from the checked config (D-44)",
  routes: "routes come from the checked config (D-44)",
  "env-file": "the environment comes from the deploy job, never a file",
  temporary: "it deploys to a throwaway account",
  "x-provision": "the guard turns automatic provisioning off",
  "experimental-provision": "the guard turns automatic provisioning off",
  "no-x-provision": "the guard turns automatic provisioning off",
  "x-auto-create": "the guard turns automatic provisioning off",
  "experimental-auto-create": "the guard turns automatic provisioning off",
  "no-x-auto-create": "the guard turns automatic provisioning off",
  var: "vars come from the checked config",
  define: "it changes the code the checked config deploys",
  alias: "it changes the code the checked config deploys",
  "keep-vars": "vars come only from the checked config",
  assets: "assets come from the checked config",
  site: "assets come from the checked config",
  "compatibility-date": "it comes from the checked config",
  "compatibility-flags": "it comes from the checked config",
  triggers: "it comes from the checked config",
  "legacy-env": "environments are always separate Workers (D-46)",
  remote: "only d1 migrations apply and d1 execute may reach a remote database",
};

function refuse(reason) {
  return { ok: false, reason };
}

export const STORAGE_IDS_VAR = "POLYPHONY_STORAGE_IDS";
export const LIFETIMES_VAR = "POLYPHONY_FERMATA_LIFETIMES";
export const SIGN_IN_LIMITS_VAR = "POLYPHONY_FERMATA_SIGN_IN_LIMITS";
/** Cadence's per-Grant limit numbers (CAD-0004, D-327), which fill GRANT_LIMIT. */
export const GRANT_LIMIT_VAR = "POLYPHONY_CADENCE_GRANT_LIMIT";
/** Cadence's limit on the pages Overture composes (FU-852), which fills PAGE_LIMIT. */
export const PAGE_LIMIT_VAR = "POLYPHONY_CADENCE_PAGE_LIMIT";
/** Cadence's Health policy (CAD-0006, D-391), which fills {{cadence-health-policy}}. */
export const HEALTH_POLICY_VAR = "POLYPHONY_CADENCE_HEALTH_POLICY";
/** Fermata's per-network limit on its public OAuth endpoints (FU-727, D-359), which fills OAUTH_NETWORK_LIMIT. */
export const OAUTH_LIMIT_VAR = "POLYPHONY_FERMATA_OAUTH_LIMIT";
/** Fermata's production Turnstile sitekey (CAD-0005), from production's state only, which fills {{fermata-turnstile-sitekey}}. */
export const TURNSTILE_SITEKEY_VAR = "POLYPHONY_FERMATA_TURNSTILE_SITEKEY";
/** Tonic's frame (TON-0005), which fills {{tonic-frame}}. */
export const TONIC_FRAME_VAR = "POLYPHONY_TONIC_FRAME";
/** Overture's site config (FU-480): one JSON object per environment (environments/lib/overture.mjs). */
export const OVERTURE_SITE_VAR = "POLYPHONY_OVERTURE_SITE";
/** Overture's chat config (OVT-0007): one JSON object per environment (environments/lib/overture.mjs). */
export const OVERTURE_CHAT_VAR = "POLYPHONY_OVERTURE_CHAT";
/** Overture's production chat sitekey (OVT-0007), from production's state only, which goes into {{overture-chat}}. */
export const OVERTURE_TURNSTILE_SITEKEY_VAR = "POLYPHONY_OVERTURE_TURNSTILE_SITEKEY";
/** Fugue's config (FUG-0011): the Owner's members, composed with variables the deploy holds (environments/lib/fugue.mjs). */
export const FUGUE_CONFIG_VAR = "POLYPHONY_FUGUE_CONFIG";

/**
 * The private settings (D-06, D-428): the limits, caps and other operating
 * numbers a deploy fills in. Only an upload is given their values, and no
 * output shows them. The one list; anything that needs it imports it.
 */
export const PRIVATE_CONFIG = Object.freeze([GRANT_LIMIT_VAR, PAGE_LIMIT_VAR, HEALTH_POLICY_VAR, SIGN_IN_LIMITS_VAR, OAUTH_LIMIT_VAR, LIFETIMES_VAR, OVERTURE_CHAT_VAR, FUGUE_CONFIG_VAR]);

/** The environment's storage ids by component ({ d1: {...}, kv: {...} }), undefined when unset. Never echoes a value. */
export function storageFactsFrom(processEnv) {
  const raw = processEnv?.[STORAGE_IDS_VAR];
  if (raw === undefined || raw === "") return { ok: true, value: undefined };
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    return refuse(`${STORAGE_IDS_VAR} is not JSON`);
  }
  const isMap = (m) => typeof m === "object" && m !== null && !Array.isArray(m) && Object.values(m).every((x) => typeof x === "string");
  if (typeof v !== "object" || v === null || Array.isArray(v) || !isMap(v.d1 ?? {}) || !isMap(v.kv ?? {})) {
    return refuse(`${STORAGE_IDS_VAR} must be { "d1": { <component>: <id> }, "kv": { <component>: <id> } }`);
  }
  return { ok: true, value: { d1: { ...(v.d1 ?? {}) }, kv: { ...(v.kv ?? {}) } } };
}

export function planWranglerCall(argv, processEnv, facts) {
  if (processEnv && Object.prototype.hasOwnProperty.call(processEnv, "CLOUDFLARE_ENV")) {
    return refuse("CLOUDFLARE_ENV is set: Wrangler would pick an environment from it; unset it and pass --env");
  }
  if (!facts || typeof facts.workerDir !== "string" || facts.workerDir === "") {
    return refuse("no checked Worker directory");
  }
  if (argv.length === 0) return refuse("no wrangler command given");
  if (argv[0].startsWith("-")) return refuse(`the command comes first, not ${argv[0]}`);
  if (argv[0] === "preview") {
    return refuse('"wrangler preview" is not allowed: Worker Previews run outside the environments and outside Access');
  }
  if (argv[0] === "dev") {
    if (argv.some((a) => a === "--remote" || a.startsWith("--remote=") || a === "-r")) {
      return refuse('"wrangler dev --remote" is not allowed: local development never reaches deployed resources');
    }
    return refuse('"wrangler dev" is local only and does not go through the guard; run it directly');
  }
  const cmd = COMMANDS.find((c) => c.words.every((w, i) => argv[i] === w));
  if (!cmd) {
    const allowed = COMMANDS.map((c) => c.words.join(" ")).join(", ");
    return refuse(`"wrangler ${argv.slice(0, 3).filter((a) => !a.startsWith("-")).join(" ")}" is not allowed through the guard; allowed: ${allowed}`);
  }
  const label = `wrangler ${cmd.words.join(" ")}`;
  const envs = [];
  const positionals = [];
  const flags = [];
  const rest = argv.slice(cmd.words.length);
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok === "--") return refuse('"--" is not allowed');
    if (!tok.startsWith("-")) {
      const re = cmd.positionals[positionals.length];
      if (re === undefined) return refuse(cmd.positionalReason ?? `argument ${JSON.stringify(tok)} is not allowed for "${label}"`);
      if (!re.test(tok)) return refuse(`argument ${JSON.stringify(tok)} is not allowed for "${label}"`);
      positionals.push(tok);
      continue;
    }
    const body = tok.startsWith("--") ? tok.slice(2) : tok.slice(1);
    const eq = body.indexOf("=");
    const name = eq < 0 ? body : body.slice(0, eq);
    const inline = eq < 0 ? undefined : body.slice(eq + 1);
    // A value never starts with "-": Wrangler would read it as a second flag
    // (--message=--temporary reaches wrangler as --message --temporary), so a
    // refused flag could ride in as a value.
    const takeValue = () => {
      let v = inline;
      if (v === undefined) {
        v = rest[i + 1];
        if (v === undefined) return { missing: true };
        i++;
      }
      if (v.startsWith("-")) return { error: `${tok}: a value may not start with "-" (${JSON.stringify(v)}): Wrangler would read it as a flag` };
      return { value: v };
    };
    if ((tok.startsWith("--") && name === "env") || (!tok.startsWith("--") && name === "e")) {
      const v = takeValue();
      if (v.error) return refuse(v.error);
      if (v.missing) return refuse(`${tok} needs a value: --env staging or --env production`);
      envs.push(v.value);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(OVERRIDES, name) && !(name in cmd.flags)) {
      return refuse(`${tok} is not allowed: ${OVERRIDES[name]}`);
    }
    const kind = Object.prototype.hasOwnProperty.call(cmd.flags, name) ? cmd.flags[name] : undefined;
    if (kind === undefined || tok.startsWith("--") !== name.length > 1) {
      return refuse(`${tok} is not allowed for "${label}"`);
    }
    if (kind === "bool") {
      if (inline !== undefined) return refuse(`${tok}: write the flag without a value`);
      flags.push(tok);
    } else {
      const v = takeValue();
      if (v.error) return refuse(v.error);
      if (v.missing) return refuse(`${tok} needs a value`);
      flags.push(`--${name}`, v.value);
    }
  }
  for (const r of cmd.requires ?? []) {
    if (!flags.includes(`--${r}`)) return refuse(`"${label}" without --${r} is not allowed: it runs only the statements given with --${r}, never a file`);
  }
  if (envs.length === 0) return refuse("--env staging or --env production is required");
  if (envs.length > 1) return refuse("--env given more than once");
  const env = envs[0];
  if (!DEPLOYED_ENVIRONMENTS.includes(env)) {
    return refuse(`--env ${env} is not allowed: only staging and production reach Cloudflare`);
  }
  // FU-532: a never-production Worker (D-280) gets no command at all on
  // production, even run through the guard directly: no Worker, routes or not.
  const component = basename(facts.workerDir);
  if (env === "production" && NEVER_PRODUCTION.includes(component)) {
    return refuse(`${component} is never deployed to production (D-280): no wrangler command runs for it there`);
  }
  const config = readDeployConfig(processEnv ?? {});
  if (!config.ok) return refuse(config.reason);
  let access;
  if (env === "staging") {
    const facts = accessFactsFrom(processEnv ?? {});
    if (!facts.ok) return facts;
    access = facts.value;
  }
  const storage = storageFactsFrom(processEnv ?? {});
  if (!storage.ok) return storage;
  const lifetimes = processEnv?.[LIFETIMES_VAR];
  const signInLimits = processEnv?.[SIGN_IN_LIMITS_VAR];
  const grantLimit = processEnv?.[GRANT_LIMIT_VAR];
  const pageLimit = processEnv?.[PAGE_LIMIT_VAR];
  const healthPolicy = processEnv?.[HEALTH_POLICY_VAR];
  const oauthLimit = processEnv?.[OAUTH_LIMIT_VAR];
  const tonicFrame = processEnv?.[TONIC_FRAME_VAR];
  const overtureSite = processEnv?.[OVERTURE_SITE_VAR];
  const overtureChat = processEnv?.[OVERTURE_CHAT_VAR];
  const overtureTurnstileSitekey = processEnv?.[OVERTURE_TURNSTILE_SITEKEY_VAR];
  const fugueConfig = processEnv?.[FUGUE_CONFIG_VAR];
  const serverName = processEnv?.[MCP_SERVER_NAME_VAR];
  const turnstileSitekey = processEnv?.[TURNSTILE_SITEKEY_VAR];
  const liveComponents = processEnv?.[LIVE_COMPONENTS_VAR];
  const configPath = generatedConfigPath(facts.workerDir, env);
  const args = [
    ...cmd.words,
    ...positionals,
    "--env",
    env,
    ...flags,
    "--config",
    configPath,
    ...PROVISIONING_OFF,
    ...(cmd.strict ? ["--strict"] : []),
  ];
  return {
    ok: true,
    env,
    args,
    configPath,
    command: label,
    holds: flags.includes("--dry-run") ? undefined : cmd.holds,
    hosts: config.value.hosts,
    access,
    ownerSubjectId: config.value.identity.POLYPHONY_OWNER_SUBJECT_ID,
    lifetimes: typeof lifetimes === "string" && lifetimes !== "" ? lifetimes : undefined,
    signInLimits: typeof signInLimits === "string" && signInLimits !== "" ? signInLimits : undefined,
    grantLimit: typeof grantLimit === "string" && grantLimit !== "" ? grantLimit : undefined,
    pageLimit: typeof pageLimit === "string" && pageLimit !== "" ? pageLimit : undefined,
    healthPolicy: typeof healthPolicy === "string" && healthPolicy !== "" ? healthPolicy : undefined,
    oauthLimit: typeof oauthLimit === "string" && oauthLimit !== "" ? oauthLimit : undefined,
    tonicFrame: typeof tonicFrame === "string" && tonicFrame !== "" ? tonicFrame : undefined,
    serverName: typeof serverName === "string" && serverName !== "" ? serverName : undefined,
    siteName: config.value.identity.POLYPHONY_SITE_NAME,
    ownerDisplayName: config.value.identity.POLYPHONY_OWNER_DISPLAY_NAME,
    overtureSite: typeof overtureSite === "string" && overtureSite !== "" ? overtureSite : undefined,
    turnstileSitekey: typeof turnstileSitekey === "string" && turnstileSitekey !== "" ? turnstileSitekey : undefined,
    overtureChat: typeof overtureChat === "string" && overtureChat !== "" ? overtureChat : undefined,
    overtureTurnstileSitekey: typeof overtureTurnstileSitekey === "string" && overtureTurnstileSitekey !== "" ? overtureTurnstileSitekey : undefined,
    liveComponents: typeof liveComponents === "string" && liveComponents !== "" ? liveComponents : undefined,
    contentLicence: config.value.identity.POLYPHONY_CONTENT_LICENCE,
    licenceHolder: config.value.identity.POLYPHONY_LICENCE_HOLDER,
    licenceRequestPointer: config.value.identity.POLYPHONY_LICENCE_REQUEST_POINTER,
    fugueConfig: typeof fugueConfig === "string" && fugueConfig !== "" ? fugueConfig : undefined,
    storage: storage.value,
    backupRecipients: processEnv?.[RECIPIENTS] || undefined,
    backupVerifyingKeys: processEnv?.[VERIFYING_KEYS] || undefined,
    commit: processEnv?.GITHUB_SHA || undefined,
  };
}

// What the guard says about a command whose text it holds back (D-428). Every
// line below is written here: nothing is copied from Wrangler's text, so the
// output is the same whatever the private settings are.

const RUNBOOK = '"When an upload fails" in development/runbooks/deploy.md';
const BINDING_KINDS = [
  ["var", (l) => Object.keys(l.vars ?? {})],
  ["KV namespace", (l) => (l.kv_namespaces ?? []).map((b) => b.binding)],
  ["D1 database", (l) => (l.d1_databases ?? []).map((b) => b.binding)],
  ["R2 bucket", (l) => (l.r2_buckets ?? []).map((b) => b.binding)],
  ["service", (l) => (l.services ?? []).map((b) => b.binding)],
  ["Durable Object", (l) => (l.durable_objects?.bindings ?? []).map((b) => b.name)],
  ["queue", (l) => (l.queues?.producers ?? []).map((b) => b.binding)],
  ["rate limit", (l) => (l.ratelimits ?? []).map((b) => b.name)],
  ["email sender", (l) => (l.send_email ?? []).map((b) => b.name)],
  ["assets", (l) => (l.assets ? [l.assets.binding] : [])],
  ["AI", (l) => (l.ai ? [l.ai.binding] : [])],
];

/** `<kind> <name>` for each binding and var of the Worker's env, and nothing else about them. */
export function bindingLines(config, env) {
  return BINDING_KINDS.flatMap(([kind, names]) => names(config.env[env]).map((n) => `${kind} ${n}`));
}

const TOKEN_REFUSED = "Cloudflare refused the deploy's API token: it has expired, was revoked, or lacks a permission this call needs";
/**
 * The causes the guard recognises, by Cloudflare's own code: the upload codes
 * it publishes (https://developers.cloudflare.com/workers/observability/errors/,
 * read 2026-12-23) that a deploy here can meet, and a refused token's.
 */
export const CAUSES_BY_CODE = Object.freeze({
  9106: TOKEN_REFUSED,
  9109: TOKEN_REFUSED,
  10000: TOKEN_REFUSED,
  10006: "Cloudflare could not parse the Worker's code",
  10007: "Cloudflare found no Worker, or no workers.dev subdomain, by that name",
  10015: "the account may not use Workers",
  10016: "Cloudflare refused the Worker's name",
  10021: "Cloudflare refused to start or accept the Worker. Run it locally, from edge/, with `pnpm exec wrangler dev --config workers/<component>/wrangler.jsonc`: an error or slow work outside its handlers stops it there too",
  10026: "Cloudflare could not parse the request",
  10027: "the Worker is over Cloudflare's size limit",
  10035: "something else was changing the same Worker at the same time. Run the job again",
  10037: "the account has as many Workers as it may have",
  10052: "a binding has no name",
  10054: "a variable or secret is over Cloudflare's size limit",
  10055: "the Worker has more variables and secrets than Cloudflare allows",
  10056: "Cloudflare could not find something a binding names",
  10057: "Cloudflare could not find a binding the upload keeps from the version before",
  10068: "the Worker has no event handler",
  10069: "the Worker has an event handler Cloudflare doesn't support",
  100342: "the account may not use the trace propagation policy the config asks for",
});

const NO_ANSWER = "Cloudflare gave no answer. Run the job again";
/** Causes Wrangler states itself, by its whole fixed error line. */
export const CAUSES_BY_LINE = Object.freeze({
  "fetch failed": NO_ANSWER,
  "Unable to resolve Cloudflare's API hostname (api.cloudflare.com or dash.cloudflare.com).": NO_ANSWER,
  "The request to Cloudflare's API timed out.": NO_ANSWER,
  "Aborting the upload operation because of conflicts. To override and upload anyway, remove the `--strict` flag": "the Worker was last changed outside the deploy, in Cloudflare's dashboard, and --strict refuses to overwrite that. Make the same change in the repo, or undo it in the dashboard, then run the job again",
});

const UNLISTED = `the cause isn't on the guard's list: see ${RUNBOOK}`;

/**
 * The guard's own sentence for why Wrangler failed. Wrangler writes
 * Cloudflare's code after its message, so only the last `[code: N]` that ends
 * a line counts: an earlier one may be text the message repeats.
 */
export function causeOf(text) {
  const plain = stripVTControlCharacters(text);
  const code = [...plain.matchAll(/\[code: (\d+)\][ \t\r]*$/gm)].at(-1)?.[1];
  if (code !== undefined) return Object.hasOwn(CAUSES_BY_CODE, code) ? `${CAUSES_BY_CODE[code]} (Cloudflare's code ${code})` : UNLISTED;
  for (const [, line] of plain.matchAll(/^\S+ \[ERROR\] (.*?)[ \t\r]*$/gm)) if (Object.hasOwn(CAUSES_BY_LINE, line)) return CAUSES_BY_LINE[line];
  return UNLISTED;
}

/** What the guard says when a held command succeeds: an upload's bindings by kind and name, or that the secrets are stored. */
export function successLines({ holds, command, worker, bindings }) {
  if (holds === "secrets") return [`${worker}: ${command}: its secrets were stored`];
  return [`${worker}: ${command} succeeded, with these bindings:`, ...bindings.map((b) => `  ${b}`)];
}

/**
 * What it says when one fails. `bundles` (uploads only): whether the same
 * Worker's dry run with stand-ins passed; when it didn't, that run has just
 * shown its error in full.
 */
export function failureLines({ holds, command, worker, status, text, bundles }) {
  const lines = [`${worker}: ${command} failed (${status === null ? "stopped by a signal" : `exit status ${status}`}). Wrangler's own text is held back, because it can repeat a private value (D-428)`];
  if (holds === "secrets") return [...lines, `Cause: ${causeOf(text)}`, "Some of the secrets may be stored already"];
  if (command === "wrangler deploy") lines.push("Part of it may be live already: a deploy uploads the Worker, releases it, then sets its routes and schedules");
  if (!bundles) return [...lines, "Cause: the Worker's dry run fails too, with the error shown above"];
  return [...lines, "The Worker bundles, so its build isn't the cause", `Cause: ${causeOf(text)}`];
}
