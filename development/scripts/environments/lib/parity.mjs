// Environment parity (PLAT-0020, D-372): what staging and production each
// run, from the repo alone, and every difference between them. A difference
// passes only when parity-allowed.json names it with a reason and a decision
// or follow-up that exists; an entry whose difference is gone is stale.
//
// Names only, never values: a var shows where its value comes from (the
// placeholder the deploy fills, or "literal"), a binding the Worker it names
// with the environment taken out, a limit its period and the deploy var that
// fills it. No host, id, secret or limit number is read into the facts.
//
// The deploy's own rules decide what each environment gets, so the report and
// the deploy can't disagree: componentsFor (deploy lists), ratelimitFill and
// CONDITIONAL_VARS (who fills a limit), appliesIn (which generated secrets).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROUTE_TABLE } from "../../../../edge/packages/testkit/src/environments.ts";
import { componentsFor, listComponents, readConfigs } from "../../deploy/lib/workers.mjs";
import { appliesIn, readManifest } from "../../deploy/lib/generated.mjs";
import { CONDITIONAL_VARS } from "../../deploy/lib/config.mjs";
import { RATELIMIT_FILLS } from "./rules.mjs";
import { readYaml } from "../../lib/workflow-policy.mjs";

export const ENVS = ["staging", "production"];
export const KINDS = ["worker", "route", "var", "binding", "secret", "pair", "limit", "schedule", "setting", "deploy-config"];
const BINDING_KINDS = ["kv_namespaces", "d1_databases", "r2_buckets", "services", "durable_objects", "queues", "send_email", "assets", "ai"];
/** Env-level settings compared whole (committed, value-free in the report: only "differs" is printed). */
export const SETTING_KEYS = ["compatibility_date", "compatibility_flags", "workers_dev", "preview_urls", "observability", "migrations", "exports", "upload_source_maps", "placement", "limits", "tail_consumers", "logpush"];
/** Env-level keys read elsewhere in the model, or ignored with a reason. Any other key is "unknown" and fails the check: it can't be excused. */
export const KNOWN_KEYS = {
  vars: "compared as var names and sources",
  ratelimits: "compared as limits",
  triggers: "compared as schedules",
  name: "ignored: the Worker name carries the environment (polyphony-<x>-<env>)",
  routes: "ignored: routes are compared through the route table, which generates them",
  ...Object.fromEntries(BINDING_KINDS.map((k) => [k, "compared as bindings"])),
  ...Object.fromEntries(SETTING_KEYS.map((k) => [k, "compared whole as a setting"])),
};
const DEPLOY_SCRIPT = { staging: "development/scripts/deploy/staging.sh", production: "development/scripts/deploy/production.sh" };

const sorted = (xs) => [...xs].sort();
const PLACEHOLDER = /^\{\{[a-z0-9-]+\}\}$/;
/** Where a var's value comes from: the whole-value placeholder the deploy fills, or "literal". Never the value. */
const sourceOf = (v) => (typeof v === "string" && PLACEHOLDER.test(v) ? v : "literal");
/** A binding's target with the environment taken out (polyphony-fermata-staging -> polyphony-fermata-ENV); ids are never targets. */
const normalise = (name, env) => (typeof name === "string" ? name.replace(new RegExp(`-${env}$`), "-ENV") : "");
/** A digest of a committed value, so two literals can be compared without the report carrying either. */
const digest = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
/** A setting's value as stable JSON, with environment-named strings normalised and object keys sorted. */
function canonical(v, env) {
  if (Array.isArray(v)) return v.map((x) => canonical(x, env));
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k], env)]));
  return typeof v === "string" ? normalise(v, env) : v;
}

function bindingsOf(level, env) {
  const out = {};
  for (const kind of BINDING_KINDS) {
    const v = level[kind];
    if (v === undefined) continue;
    const m = {};
    if (kind === "durable_objects") for (const b of v.bindings ?? []) m[b.name] = b.class_name ?? "";
    else if (kind === "queues") for (const b of v.producers ?? []) m[b.binding] = normalise(b.queue, env);
    else if (kind === "assets" || kind === "ai") m[v.binding] = kind;
    else if (kind === "send_email") for (const b of v) m[b.name] = "send_email";
    else for (const b of v) m[b.binding] = kind === "services" ? normalise(b.service, env) + (b.entrypoint ? `#${b.entrypoint}` : "") : kind === "d1_databases" ? normalise(b.database_name, env) : kind === "r2_buckets" ? normalise(b.bucket_name, env) : kind;
    out[kind] = m;
  }
  return out;
}

/** The deploy var that fills a placeholder, by CONDITIONAL_VARS. */
function fillerOf(placeholder) {
  for (const [name, ps] of Object.entries(CONDITIONAL_VARS)) if (ps.includes(placeholder)) return name;
  return placeholder;
}

function limitsOf(component, level, env, fills) {
  const out = {};
  for (const b of level.ratelimits ?? []) {
    const key = `${component}:${b.name}`;
    const envs = fills[key] ?? RATELIMIT_FILLS[key]?.envs ?? [];
    const fill = envs.includes(env) ? RATELIMIT_FILLS[key]?.placeholder : undefined;
    out[b.name] = { period: b.simple?.period ?? null, filledBy: fill ? fillerOf(fill) : "committed marker" };
  }
  return out;
}

/**
 * The facts for both environments, from plain inputs:
 * { all, lists: { stagingOnly, held }, configs, routeTable, manifest, jobEnv: { staging, production }, fills? }.
 */
export function parityFacts({ all, lists, configs, routeTable, manifest, jobEnv, fills = {} }) {
  const facts = { top: {} };
  for (const c of all) {
    const cfg = configs[c] ?? {};
    facts.top[c] = { vars: sorted(Object.keys(cfg.vars ?? {})), bindings: sorted(Object.values(bindingsOf(cfg, "local")).flatMap((m) => Object.keys(m))) };
  }
  for (const env of ENVS) {
    const { components } = componentsFor(env, all, lists.stagingOnly, lists.held);
    const workers = sorted(components);
    const routes = [];
    for (const c of workers) for (const r of routeTable[c] ?? []) if (!Array.isArray(r.environments) || r.environments.includes(env)) routes.push({ component: c, path: r.path, match: r.match });
    const config = {};
    for (const c of workers) {
      const level = configs[c]?.env?.[env] ?? {};
      const vars = {};
      const literals = {};
      for (const [k, v] of Object.entries(level.vars ?? {})) {
        if (k === "POLYPHONY_ENVIRONMENT") continue;
        vars[k] = sourceOf(v);
        if (vars[k] === "literal") literals[k] = digest(v);
      }
      const settings = {};
      for (const k of SETTING_KEYS) if (level[k] !== undefined) settings[k] = digest(canonical(level[k], env));
      const unknown = sorted(Object.keys(level).filter((k) => !Object.hasOwn(KNOWN_KEYS, k)));
      const secrets = sorted((manifest.workers[c] ?? []).filter((r) => !r.pair && appliesIn(r, env)).map((r) => r.name));
      config[c] = { vars, literals, settings, unknown, bindings: bindingsOf(level, env), limits: limitsOf(c, level, env, fills), crons: sorted(level.triggers?.crons ?? []), secrets };
    }
    const pairs = {};
    for (const [c, rows] of Object.entries(manifest.workers)) {
      for (const r of rows) {
        if (!r.pair || !appliesIn(r, env)) continue;
        const p = (pairs[r.pair] ??= { holder: null, verifiers: [] });
        if (!workers.includes(c)) continue;
        if (r.kind === "ed25519-private") p.holder = c;
        else p.verifiers.push(c);
      }
    }
    for (const p of Object.values(pairs)) p.verifiers.sort();
    facts[env] = { workers, routes, config, pairs, deployConfig: sorted(jobEnv[env] ?? []) };
  }
  return facts;
}

const sideOnly = (inS, inP) => (inS && !inP ? "staging only" : !inS && inP ? "production only" : null);
const keysOf = (a, b) => sorted(new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]));

/** Every difference between staging and production, as { kind, subject }, in a stable order. */
export function differences(facts) {
  const S = facts.staging;
  const P = facts.production;
  const out = [];
  const add = (kind, subject) => out.push({ kind, subject });
  for (const c of sorted(new Set([...S.workers, ...P.workers]))) {
    const side = sideOnly(S.workers.includes(c), P.workers.includes(c));
    if (side) add("worker", `${c}: ${side}`);
  }
  const both = S.workers.filter((c) => P.workers.includes(c));
  // Routes: a production row is covered on staging when a staging prefix row of the same Worker contains it.
  const covers = (rows, r) => rows.some((s) => s.component === r.component && (s.path === r.path || (s.match === "prefix" && (r.path + "/").startsWith(s.path + "/"))));
  for (const r of S.routes.filter((r) => both.includes(r.component))) if (!P.routes.some((p) => p.component === r.component && p.path === r.path && p.match === r.match)) add("route", `${r.component} ${r.path} (${r.match}): staging only`);
  for (const r of P.routes.filter((r) => both.includes(r.component))) if (!covers(S.routes, r)) add("route", `${r.component} ${r.path} (${r.match}): production only`);
  for (const c of both) {
    const s = S.config[c];
    const p = P.config[c];
    const swapped = new Set();
    for (const n of keysOf(Object.fromEntries(s.secrets.map((x) => [x, 1])), Object.fromEntries(p.secrets.map((x) => [x, 1])))) {
      const inS = s.secrets.includes(n);
      const inP = p.secrets.includes(n);
      if (inS && inP) continue;
      if (!inS && n in s.vars) { add("secret", `${c} ${n}: var on staging, secret on production`); swapped.add(n); }
      else if (!inP && n in p.vars) { add("secret", `${c} ${n}: secret on staging, var on production`); swapped.add(n); }
      else add("secret", `${c} ${n}: ${sideOnly(inS, inP)}`);
    }
    for (const n of keysOf(s.vars, p.vars)) {
      if (swapped.has(n)) continue;
      const side = sideOnly(n in s.vars, n in p.vars);
      if (side) add("var", `${c} ${n}: ${side}`);
      else if (s.vars[n] !== p.vars[n]) add("var", `${c} ${n}: staging ${s.vars[n]}, production ${p.vars[n]}`);
      else if (s.vars[n] === "literal" && s.literals[n] !== p.literals[n]) add("var", `${c} ${n}: committed literals differ`);
    }
    for (const k of keysOf(s.settings, p.settings)) {
      const side = sideOnly(k in s.settings, k in p.settings);
      if (side) add("setting", `${c} ${k}: ${side}`);
      else if (s.settings[k] !== p.settings[k]) add("setting", `${c} ${k}: differs`);
    }
    for (const kind of keysOf(s.bindings, p.bindings)) {
      const sb = s.bindings[kind] ?? {};
      const pb = p.bindings[kind] ?? {};
      for (const n of keysOf(sb, pb)) {
        const side = sideOnly(n in sb, n in pb);
        if (side) add("binding", `${c} ${kind} ${n}: ${side}`);
        else if (sb[n] !== pb[n]) add("binding", `${c} ${kind} ${n}: staging ${sb[n]}, production ${pb[n]}`);
      }
    }
    for (const n of keysOf(s.limits, p.limits)) {
      const side = sideOnly(n in s.limits, n in p.limits);
      if (side) { add("limit", `${c} ${n}: ${side}`); continue; }
      const a = s.limits[n];
      const b = p.limits[n];
      if (a.filledBy !== b.filledBy) add("limit", `${c} ${n}: filled by ${a.filledBy} on staging, ${b.filledBy} on production`);
      if (a.period !== b.period) add("limit", `${c} ${n}: committed period differs`);
    }
    for (const cron of sorted(new Set([...s.crons, ...p.crons]))) {
      const side = sideOnly(s.crons.includes(cron), p.crons.includes(cron));
      if (side) add("schedule", `${c} ${cron}: ${side}`);
    }
  }
  for (const [env, F] of [["staging", S], ["production", P]]) {
    for (const c of F.workers) for (const k of F.config[c].unknown) add("unknown", `${c} ${k}: a ${env} setting the parity check doesn't know; compare it or ignore it with a reason in KNOWN_KEYS`);
  }
  for (const name of keysOf(S.pairs, P.pairs)) {
    const a = S.pairs[name] ?? { holder: null, verifiers: [] };
    const b = P.pairs[name] ?? { holder: null, verifiers: [] };
    if (a.holder !== b.holder) add("pair", `${name} holder: staging ${a.holder ?? "none"}; production ${b.holder ?? "none"}`);
    if (a.verifiers.join() !== b.verifiers.join()) add("pair", `${name} verifiers: staging ${a.verifiers.join(", ") || "none"}; production ${b.verifiers.join(", ") || "none"}`);
  }
  for (const n of sorted(new Set([...S.deployConfig, ...P.deployConfig]))) {
    const side = sideOnly(S.deployConfig.includes(n), P.deployConfig.includes(n));
    if (side) add("deploy-config", `${n}: ${side}`);
  }
  return out;
}

const REF = /^(D|FU)-(\d{1,4})$/;

/** Whether a D- or FU- reference names a file in the repo. */
export function refExistsIn(repo) {
  const dirs = { D: join(repo, "requirements/decisions"), FU: join(repo, "development/backlog/followups") };
  return (ref) => {
    const m = REF.exec(ref);
    if (!m) return false;
    const prefix = `${m[1]}-${m[2].padStart(4, "0")}-`;
    return existsSync(dirs[m[1]]) && readdirSync(dirs[m[1]]).some((f) => f.startsWith(prefix) && f.endsWith(".md"));
  };
}

/**
 * Splits the differences by the allowed file: explained (with why and ref),
 * unexplained (no entry), stale (an entry with no difference) and invalid
 * (an entry with no reason, an unknown kind or a ref that names no file).
 */
export function judge(diffs, allowed, refExists) {
  const invalid = [];
  const good = [];
  for (const e of Array.isArray(allowed) ? allowed : []) {
    const problems = [];
    if (!KINDS.includes(e?.kind)) problems.push("unknown kind");
    if (typeof e?.subject !== "string" || e.subject === "") problems.push("no subject");
    if (typeof e?.why !== "string" || e.why.trim() === "") problems.push("no reason");
    if (typeof e?.ref !== "string" || !REF.test(e.ref) || !refExists(e.ref)) problems.push("ref names no decision or follow-up file");
    if (problems.length) invalid.push({ ...e, problems });
    else good.push(e);
  }
  const key = (d) => `${d.kind}\u0000${d.subject}`;
  const byKey = new Map(good.map((e) => [key(e), e]));
  const explained = [];
  const unexplained = [];
  for (const d of diffs) {
    const e = byKey.get(key(d));
    if (e) explained.push({ ...d, why: e.why, ref: e.ref });
    else unexplained.push(d);
  }
  const seen = new Set(diffs.map(key));
  const stale = good.filter((e) => !seen.has(key(e)));
  return { explained, unexplained, stale, invalid };
}

const cell = (s) => String(s).replace(/\|/g, "\\|");
const row = (...cells) => `| ${cells.map(cell).join(" | ")} |`;

/** The report, as Markdown. */
export function renderMarkdown(facts, judged) {
  const S = facts.staging;
  const P = facts.production;
  const L = ["# Staging and production (PLAT-0020, D-372)", ""];
  const bad = judged.unexplained.length + judged.stale.length + judged.invalid.length;
  L.push(bad === 0 ? `Every difference is explained (${judged.explained.length}).` : `**${bad} problem(s):** ${judged.unexplained.length} unexplained, ${judged.stale.length} stale, ${judged.invalid.length} invalid.`, "");
  const section = (title, kind, body) => {
    L.push(`## ${title}`, "", ...body, "");
    const ds = [...judged.explained.filter((d) => d.kind === kind), ...judged.unexplained.filter((d) => d.kind === kind).map((d) => ({ ...d, why: "**not explained**", ref: "" }))];
    if (ds.length) L.push("| Difference | Why | Ref |", "| --- | --- | --- |", ...ds.map((d) => row(d.subject, d.why, d.ref)), "");
  };
  section("Workers", "worker", ["| Staging | Production |", "| --- | --- |", row(S.workers.join(", "), P.workers.join(", "))]);
  const routeRows = (rs) => rs.map((r) => `${r.component} ${r.path}${r.match === "prefix" ? "*" : ""}`).join(", ");
  section("Routes", "route", ["| Staging | Production |", "| --- | --- |", row(routeRows(S.routes), routeRows(P.routes))]);
  const perWorker = (fn, top = true) => {
    const lines = top ? ["| Worker | Top level (local) | Staging | Production |", "| --- | --- | --- | --- |"] : ["| Worker | Staging | Production |", "| --- | --- | --- |"];
    for (const c of sorted(new Set([...S.workers, ...P.workers]))) lines.push(row(c, ...fn(c)));
    return lines;
  };
  const vars = (cfg) => (cfg ? Object.entries(cfg.vars).map(([k, v]) => `${k}=${v}`).join(", ") || "none" : "not deployed");
  section("Vars", "var", perWorker((c) => [facts.top[c]?.vars.join(", ") || "none", vars(S.config[c]), vars(P.config[c])]));
  const binds = (cfg) => (cfg ? Object.entries(cfg.bindings).flatMap(([k, m]) => Object.entries(m).map(([n, t]) => `${n} (${k}${t && t !== k ? ` ${t}` : ""})`)).join(", ") || "none" : "not deployed");
  section("Bindings", "binding", perWorker((c) => [facts.top[c]?.bindings.join(", ") || "none", binds(S.config[c]), binds(P.config[c])]));
  const secrets = (cfg) => (cfg ? cfg.secrets.join(", ") || "none" : "not deployed");
  section("Secrets and key pairs", "secret", perWorker((c) => [secrets(S.config[c]), secrets(P.config[c])], false));
  const pairLines = ["| Pair | Staging | Production |", "| --- | --- | --- |"];
  for (const name of keysOf(S.pairs, P.pairs)) {
    const f = (p) => (p ? `holder ${p.holder ?? "none"}; verifiers ${p.verifiers.join(", ") || "none"}` : "none");
    pairLines.push(row(name, f(S.pairs[name]), f(P.pairs[name])));
  }
  section("Key pairs", "pair", pairLines);
  const limits = (cfg) => (cfg ? Object.entries(cfg.limits).map(([n, l]) => `${n} (period ${l.period ?? "?"}, ${l.filledBy})`).join(", ") || "none" : "not deployed");
  section("Limits", "limit", perWorker((c) => [limits(S.config[c]), limits(P.config[c])], false));
  const crons = (cfg) => (cfg ? cfg.crons.join(", ") || "none" : "not deployed");
  section("Schedules", "schedule", perWorker((c) => [crons(S.config[c]), crons(P.config[c])], false));
  const settings = (cfg) => (cfg ? Object.keys(cfg.settings).join(", ") || "none" : "not deployed");
  section("Settings", "setting", perWorker((c) => [settings(S.config[c]), settings(P.config[c])], false));
  section("Deploy config names", "deploy-config", ["| Staging job | Production job |", "| --- | --- |", row(S.deployConfig.join(", "), P.deployConfig.join(", "))]);
  const unknown = judged.unexplained.filter((d) => d.kind === "unknown");
  if (unknown.length) L.push("## Settings the check doesn't know", "", ...unknown.map((d) => `- ${d.subject}`), "");
  if (judged.stale.length || judged.invalid.length) {
    L.push("## Problems in parity-allowed.json", "");
    for (const e of judged.stale) L.push(`- stale: ${e.kind} "${e.subject}" no longer differs; remove it`);
    for (const e of judged.invalid) L.push(`- invalid: ${e.kind} "${e.subject}": ${e.problems.join(", ")}`);
    L.push("");
  }
  return L.join("\n");
}

/** The env names the deploy script sees in deploy.yml's staging and production jobs: workflow-level, job-level and its own step's. */
export function deployJobEnv(workflowText) {
  const doc = readYaml(workflowText, "deploy.yml");
  const out = {};
  for (const env of ENVS) {
    const steps = doc?.jobs?.[env]?.steps ?? [];
    const step = steps.find((s) => typeof s?.run === "string" && s.run.trim() === DEPLOY_SCRIPT[env]);
    if (!step) throw new Error(`deploy.yml: the ${env} job has no step that runs ${DEPLOY_SCRIPT[env]}`);
    out[env] = sorted(new Set([...Object.keys(doc?.env ?? {}), ...Object.keys(doc.jobs[env].env ?? {}), ...Object.keys(step.env ?? {})]));
  }
  return out;
}

/** The parity inputs, read from a repo checkout. */
export function readRepoFacts(repo) {
  const all = listComponents(join(repo, "edge/workers"));
  const read = (p) => JSON.parse(readFileSync(join(repo, p), "utf8"));
  return {
    all,
    lists: { stagingOnly: read("development/scripts/deploy/staging-only.json"), held: read("development/scripts/deploy/held.json") },
    configs: readConfigs(repo, all),
    routeTable: ROUTE_TABLE,
    manifest: readManifest(read("development/scripts/deploy/secrets.json")),
    jobEnv: deployJobEnv(readFileSync(join(repo, ".github/workflows/deploy.yml"), "utf8")),
  };
}
