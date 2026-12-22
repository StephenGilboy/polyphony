// The infra gate step's static checks (INFRA-0002, INFRA-0005): naming
// (D-46), where the access and mail-capture modules may be called, what an Access policy and
// application may never hold (INFRA-0005), identical backend and encryption blocks in
// every root (D-47), no account-private value in the repo (D-06), lock files
// that agree with tools.table, and a CLI config that installs providers only
// from the local mirror. Pure functions over file text, plus a CLI.
//
// Usage: node static-checks.mjs <repo-root> [<tofu-cli-config>]
//        node static-checks.mjs --cli-config <tofu-cli-config>
// Prints one line per finding, "infra: <rule>: <where>: <what>", and exits 1
// if there is any.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { stripComments, blocks, attributes, stringLiterals } from "./hcl.mjs";

export const ROOTS = ["staging", "production", "shared"];
export const ENVIRONMENTS = ["staging", "production"];
const COMPONENT = "[a-z][a-z0-9]*";

// The attribute that carries a resource's Cloudflare name, by type. A type
// not listed here, and not in HOSTNAME_TYPES or UNNAMED_TYPES, fails the
// check until someone reviews how it is named.
export const NAME_ATTRIBUTE = {
  cloudflare_turnstile_widget: "name",
  cloudflare_r2_bucket: "name",
  cloudflare_d1_database: "name",
  cloudflare_workers_kv_namespace: "title",
  cloudflare_queue: "queue_name",
  cloudflare_zero_trust_access_application: "name",
  cloudflare_zero_trust_access_policy: "name",
  cloudflare_zero_trust_access_service_token: "name",
  cloudflare_notification_policy: "name",
  // A label only, but named like everything else (INFRA-0007).
  cloudflare_email_routing_rule: "name",
  // The zone's rate limiting entry point (FU-635, D-365).
  cloudflare_ruleset: "name",
};
// Their `name` is a hostname Polyphony owns, not a resource name (reviewed).
export const HOSTNAME_TYPES = new Set(["cloudflare_dns_record", "cloudflare_email_sending_subdomain", "cloudflare_email_routing_dns"]);
// No name at all (reviewed). The last two are settings of an R2 bucket, whose own name is checked (OPS-0005).
export const UNNAMED_TYPES = new Set(["cloudflare_email_routing_settings", "cloudflare_r2_bucket_lock", "cloudflare_r2_bucket_lifecycle"]);

// Templates a module may use; var.component and the storage map's keys are
// validated against COMPONENT, var.environment against the environments. A
// fixed lower-case suffix may follow the component, for a module that names
// more than one thing (the access module's polyphony-accessowner-staging),
// and the result is still one component.
const MODULE_TEMPLATE = /^polyphony-\$\{(var\.component|each\.key)\}[a-z0-9]*-\$\{var\.environment\}$/;
// The shared root's state buckets, one per root: for_each over ROOTS.
const STATE_BUCKET_TEMPLATE = "polyphony-tfstate-${each.key}";

const PRIVATE_NAME = /^(account_id|zone_id|state_passphrase)$|(allowlist|emails?|limits?)$/;
const HEX32 = /(?<![0-9A-Fa-f])[0-9a-fA-F]{32}(?![0-9A-Fa-f])/g;
// Test fixtures may use an id that is 30 zeros and two hex digits: no real
// account or zone id looks like that.
const FIXTURE_ID = /^0{30}[0-9a-f]{2}$/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const finding = (rule, where, what) => ({ rule, where, what });

function unquote(v) {
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(v ?? "");
  return m ? m[1] : null;
}

/** Where a file sits: { kind: "root", root } or { kind: "module", module }. */
export function placeOf(path) {
  const parts = path.split("/");
  if (parts[0] === "infra" && parts[1] === "roots") return { kind: "root", root: parts[2] };
  if (parts[0] === "infra" && parts[1] === "modules") return { kind: "module", module: parts[2] };
  return { kind: "other" };
}

/** Naming rule (D-46): files = [{path, text}] of .tf files. */
export function checkNames(files) {
  const out = [];
  for (const f of files) {
    if (!f.path.endsWith(".tf")) continue;
    const place = placeOf(f.path);
    for (const b of blocks(stripComments(f.text))) {
      if (b.type !== "resource") continue;
      const [type, label] = b.labels;
      const where = `${f.path}:${b.line} ${type}.${label}`;
      if (!type.startsWith("cloudflare_")) continue;
      if (HOSTNAME_TYPES.has(type) || UNNAMED_TYPES.has(type)) continue;
      const attr = NAME_ATTRIBUTE[type];
      if (!attr) {
        out.push(finding("naming", where, `${type} is not on the naming rule's reviewed list (static-checks.mjs NAME_ATTRIBUTE)`));
        continue;
      }
      const raw = attributes(b.body)[attr];
      const value = unquote(raw);
      if (value === null) {
        out.push(finding("naming", where, `${attr} must be a string the rule can read, got ${raw ?? "nothing"}`));
        continue;
      }
      if (!nameAllowed(value, place)) {
        out.push(finding("naming", where, `${attr} "${value}" does not follow polyphony-<component>-<environment>${place.kind === "root" ? ` for root ${place.root}` : ""}`));
      }
    }
  }
  return out;
}

export function nameAllowed(value, place) {
  if (place.kind === "module") return MODULE_TEMPLATE.test(value);
  if (place.kind !== "root" || !ROOTS.includes(place.root)) return false;
  if (place.root === "shared" && value === STATE_BUCKET_TEMPLATE) return true;
  return new RegExp(`^polyphony-${COMPONENT}-${place.root}$`).test(value);
}

/** Module blocks in a root: [{label, source, line}]. */
function moduleCalls(text) {
  return blocks(stripComments(text))
    .filter((b) => b.type === "module")
    .map((b) => ({ label: b.labels[0], source: unquote(attributes(b.body).source) ?? "", line: b.line }));
}

const moduleName = (source) => source.replace(/\/+$/, "").split("/").pop();

/** Only staging calls `access`; only shared calls `observability`; only production calls `rate-limit` and `turnstile` (Fermata's widget; staging uses the test pair, D-267); otherwise production calls nothing staging doesn't. */
export function checkModuleCalls(files) {
  const out = [];
  const byRoot = {};
  for (const f of files) {
    const place = placeOf(f.path);
    if (!f.path.endsWith(".tf")) continue;
    const calls = moduleCalls(f.text);
    for (const c of calls) {
      if (place.kind !== "root") continue;
      (byRoot[place.root] ??= new Set()).add(moduleName(c.source));
      if ((c.label === "access" || moduleName(c.source) === "access") && place.root !== "staging") {
        out.push(finding("access-staging-only", `${f.path}:${c.line}`, "only the staging root may call the access module"));
      }
      // Staging's mail capture store (D-280): never production's or shared's.
      if ((c.label === "mail_capture" || moduleName(c.source) === "mail-capture") && place.root !== "staging") {
        out.push(finding("mail-capture-staging-only", `${f.path}:${c.line}`, "only the staging root may call the mail-capture module (D-280)"));
      }
      // The zone's one rate limiting entry point (FU-635, D-365): production's own.
      if ((c.label === "rate_limit" || moduleName(c.source) === "rate-limit") && place.root !== "production") {
        out.push(finding("rate-limit-production-only", `${f.path}:${c.line}`, `only the production root may call the rate-limit module: a zone has one rate limiting entry point, and ${place.root} may share production's zone (D-365)`));
      }
      // The account-wide alerts (OPS-0004, D-305): applied once, by the shared root.
      if ((c.label === "observability" || moduleName(c.source) === "observability") && place.root !== "shared") {
        out.push(finding("observability-shared-only", `${f.path}:${c.line}`, "only the shared root may call the observability module: its alerts are account-wide (D-305)"));
      }
    }
  }
  const staging = byRoot.staging ?? new Set();
  const productionOnly = new Set(["rate-limit", "turnstile"]);
  for (const m of byRoot.production ?? []) {
    if (!staging.has(m) && !productionOnly.has(m)) out.push(finding("same-modules", "infra/roots/production", `production calls module ${m}, which staging doesn't`));
  }
  const stagingOnly = new Set(["dns", "access", "mail-capture"]);
  for (const m of staging) {
    if (!(byRoot.production ?? new Set()).has(m) && !stagingOnly.has(m)) {
      out.push(finding("same-modules", "infra/roots/staging", `staging calls module ${m}, which production doesn't (only dns, access and mail-capture are staging's own)`));
    }
  }
  return out;
}

// INFRA-0005: what no Access policy, group or application may hold (no
// bypass, no everyone, no any valid service token, no Managed OAuth, no
// preflight bypass), and the lifecycles that keep renewal reviewed.
const ACCESS_TYPES = new Set(["cloudflare_zero_trust_access_application", "cloudflare_zero_trust_access_policy", "cloudflare_zero_trust_access_group"]);
const ACCESS_FORBIDDEN = [
  [/\bdecision\s*=\s*"bypass"/, 'decision = "bypass": Polyphony never bypasses Access (OQ-14)'],
  [/\beveryone\b/, "everyone: a policy admits named identities or tokens only"],
  [/\bany_valid_service_token\b/, "any_valid_service_token: every token on a shared account would get in"],
  [/\boauth_configuration\b/, "oauth_configuration: Managed OAuth would answer Polyphony's own OAuth metadata and 401s (OQ-14)"],
  [/\boptions_preflight_bypass\s*=\s*true\b/, "options_preflight_bypass = true: no request skips Access"],
];
const GENERATION_TRIGGER = "[terraform_data.generation[each.key]]";

export function checkAccess(files) {
  const out = [];
  for (const f of files) {
    if (!f.path.endsWith(".tf")) continue;
    const text = stripComments(f.text);
    if (/\bprevent_destroy\s*=\s*false\b/.test(text)) out.push(finding("access", f.path, "prevent_destroy = false is not allowed: leave it out or set it true"));
    for (const b of blocks(text)) {
      if (b.type !== "resource") continue;
      const [type, label] = b.labels;
      const where = `${f.path}:${b.line} ${type}.${label}`;
      if (ACCESS_TYPES.has(type)) for (const [re, why] of ACCESS_FORBIDDEN) if (re.test(b.body)) out.push(finding("access", where, why));
      const life = blocks(b.body).find((x) => x.type === "lifecycle");
      const la = life ? attributes(life.body) : {};
      if (type === "cloudflare_zero_trust_access_application" && la.prevent_destroy !== "true") {
        out.push(finding("access", where, "the Access application needs lifecycle { prevent_destroy = true }: its audience tag is what the Workers check"));
      }
      if (type === "cloudflare_zero_trust_access_service_token") {
        if ((la.replace_triggered_by ?? "").replace(/\s+/g, "") !== GENERATION_TRIGGER) out.push(finding("access", where, `a token's only replace_triggered_by is ${GENERATION_TRIGGER} (renewal through a reviewed generation bump)`));
        if (la.create_before_destroy !== "true") out.push(finding("access", where, "a token needs create_before_destroy = true, so a renewal never leaves a gap"));
        if ("prevent_destroy" in la) out.push(finding("access", where, "no prevent_destroy on a token: it would make renewal impossible; infra-apply.sh guards replacement"));
      }
    }
  }
  return out;
}

/** The terraform block's backend and encryption, identical in every root. */
export function checkBackends(files, rootDirs) {
  const out = [];
  for (const d of rootDirs) {
    if (!ROOTS.includes(d)) out.push(finding("roots", `infra/roots/${d}`, `unknown root; the roots are ${ROOTS.join(", ")}`));
  }
  const normalised = {};
  for (const root of ROOTS) {
    const tfs = files.filter((f) => f.path.startsWith(`infra/roots/${root}/`) && f.path.endsWith(".tf"));
    const tblocks = tfs.flatMap((f) => blocks(stripComments(f.text)).filter((b) => b.type === "terraform").map((b) => ({ ...b, path: f.path })));
    const withBackend = tblocks.filter((b) => blocks(b.body).some((x) => x.type === "backend"));
    if (withBackend.length !== 1) {
      out.push(finding("backend", `infra/roots/${root}`, `expected one terraform block with a backend, found ${withBackend.length}`));
      continue;
    }
    const t = withBackend[0];
    const inner = blocks(t.body);
    const backend = inner.filter((b) => b.type === "backend");
    const enc = inner.filter((b) => b.type === "encryption");
    const where = `${t.path}:${t.line}`;
    if (backend.length !== 1 || backend[0].labels[0] !== "s3") out.push(finding("backend", where, 'the backend must be one backend "s3" block'));
    else {
      const a = attributes(backend[0].body);
      if (unquote(a.bucket) !== `polyphony-tfstate-${root}`) out.push(finding("backend", where, `bucket must be polyphony-tfstate-${root}`));
      if (unquote(a.key) !== `${root}.tfstate`) out.push(finding("backend", where, `key must be ${root}.tfstate`));
      if (a.use_lockfile !== "true") out.push(finding("backend", where, "use_lockfile = true is required (state locking)"));
      for (const k of ["endpoint", "endpoints", "access_key", "secret_key", "token", "profile", "shared_credentials_files"]) {
        if (k in a || blocks(backend[0].body).some((x) => x.type === k)) out.push(finding("backend", where, `${k} must come from the environment, not the file`));
      }
    }
    if (enc.length !== 1) out.push(finding("encryption", where, "an encryption block is required"));
    else {
      const e = blocks(enc[0].body);
      for (const target of ["state", "plan"]) {
        const tb = e.filter((x) => x.type === target);
        if (tb.length !== 1 || attributes(tb[0].body).enforced !== "true") out.push(finding("encryption", where, `${target} { enforced = true } is required`));
      }
      const kp = e.filter((x) => x.type === "key_provider" && x.labels[0] === "pbkdf2");
      if (!kp.length) out.push(finding("encryption", where, 'key_provider "pbkdf2" is required'));
      else if (kp.some((x) => attributes(x.body).passphrase !== "var.state_passphrase")) out.push(finding("encryption", where, "passphrase = var.state_passphrase is required (the passphrase comes from an environment secret)"));
      if (!e.some((x) => x.type === "method" && x.labels[0] === "aes_gcm")) out.push(finding("encryption", where, 'method "aes_gcm" is required'));
      if (e.some((x) => x.type === "method" && x.labels[0] === "unencrypted")) out.push(finding("encryption", where, "the unencrypted method is not allowed"));
    }
    normalised[root] = t.body.split(root).join("<root>").replace(/[ \t]+/g, " ");
  }
  const roots = Object.keys(normalised);
  for (const r of roots.slice(1)) {
    if (normalised[r] !== normalised[roots[0]]) out.push(finding("same-backend", `infra/roots/${r}`, `its terraform block differs from ${roots[0]}'s apart from the root name`));
  }
  return out;
}

/** No account-private value in the repo (D-06). */
export function checkPrivate(files) {
  const out = [];
  for (const f of files) {
    const text = stripComments(f.text);
    for (const m of text.matchAll(HEX32)) {
      if (FIXTURE_ID.test(m[0])) continue;
      const line = text.slice(0, m.index).split("\n").length;
      out.push(finding("private", `${f.path}:${line}`, "a 32-hex-digit literal (an account, zone or token id?) must come from an environment secret"));
    }
    for (const m of text.matchAll(EMAIL)) {
      const line = text.slice(0, m.index).split("\n").length;
      out.push(finding("private", `${f.path}:${line}`, "an email address must come from an environment secret"));
    }
    if (f.path.endsWith(".tfvars")) {
      for (const [k] of Object.entries(attributes(text))) {
        if (PRIVATE_NAME.test(k)) out.push(finding("private", f.path, `${k} must come from an environment secret (TF_VAR_${k}), not a tfvars file`));
      }
      continue;
    }
    if (!f.path.endsWith(".tf")) continue;
    for (const b of blocks(text)) {
      if (b.type !== "variable") continue;
      const name = b.labels[0];
      const a = attributes(b.body);
      const where = `${f.path}:${b.line} var.${name}`;
      const isPrivate = PRIVATE_NAME.test(name) || a.sensitive === "true";
      if (isPrivate && "default" in a) out.push(finding("private", where, "a private variable has no default: it comes from an environment secret"));
      if (PRIVATE_NAME.test(name) && a.sensitive !== "true") out.push(finding("private", where, "a private variable must be sensitive = true"));
    }
  }
  return out;
}

/** Rows of tools.table: [{tool, platform, member, sha, url}]. */
export function parseToolsTable(text) {
  return text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => {
    const [tool, platform, member, sha, url] = l.split(/\s+/);
    return { tool, platform, member, sha, url };
  });
}

/** The roots' lock files carry exactly the pinned provider zips' sha256. */
export function checkLocks(lockFiles, toolsTable, rootFiles) {
  const out = [];
  const rows = parseToolsTable(toolsTable);
  const provider = rows.filter((r) => r.tool === "tofu-provider-cloudflare");
  const tofu = rows.filter((r) => r.tool === "tofu");
  const pv = new Set(provider.map((r) => /_(\d+\.\d+\.\d+)_/.exec(r.url)?.[1]));
  const tv = new Set(tofu.map((r) => /\/v(\d+\.\d+\.\d+)\//.exec(r.url)?.[1]));
  if (provider.length !== 4 || pv.size !== 1) return [finding("locks", "tools.table", "expected four tofu-provider-cloudflare rows of one version")];
  if (tofu.length !== 4 || tv.size !== 1) return [finding("locks", "tools.table", "expected four tofu rows of one version")];
  const version = [...pv][0];
  const tofuVersion = [...tv][0];
  const want = provider.map((r) => `zh:${r.sha}`).sort();
  for (const root of ROOTS) {
    const path = `infra/roots/${root}/.terraform.lock.hcl`;
    const lf = lockFiles.find((f) => f.path === path);
    if (!lf) { out.push(finding("locks", path, "missing: every root commits its lock file")); continue; }
    const pblocks = blocks(stripComments(lf.text)).filter((b) => b.type === "provider");
    if (pblocks.length !== 1 || pblocks[0].labels[0] !== "registry.opentofu.org/cloudflare/cloudflare") {
      out.push(finding("locks", path, "expected exactly one provider, registry.opentofu.org/cloudflare/cloudflare"));
      continue;
    }
    const a = attributes(pblocks[0].body);
    if (unquote(a.version) !== version) out.push(finding("locks", path, `version must be ${version} (tools.table)`));
    const hashes = [...pblocks[0].body.matchAll(/"((?:zh|h1):[^"]+)"/g)].map((m) => m[1]);
    const zh = hashes.filter((h) => h.startsWith("zh:")).sort();
    const h1 = hashes.filter((h) => h.startsWith("h1:"));
    if (JSON.stringify(zh) !== JSON.stringify(want)) out.push(finding("locks", path, "its zh: hashes must be exactly the four provider sha256 in tools.table"));
    if (h1.length !== 4) out.push(finding("locks", path, `expected one h1: hash per platform (4), found ${h1.length}`));
  }
  for (const f of rootFiles) {
    if (!f.path.endsWith(".tf")) continue;
    for (const b of blocks(stripComments(f.text)).filter((x) => x.type === "terraform")) {
      const a = attributes(b.body);
      if ("required_version" in a && unquote(a.required_version) !== tofuVersion) out.push(finding("locks", f.path, `required_version must be ${tofuVersion} (tools.table)`));
      const rp = blocks(b.body).find((x) => x.type === "required_providers");
      if (rp && !new RegExp(`version\\s*=\\s*"${version.replace(/\./g, "\\.")}"`).test(rp.body)) out.push(finding("locks", f.path, `the cloudflare provider must be pinned to exactly ${version}`));
    }
  }
  return out;
}

/** tofu's CLI config: providers only from the filesystem mirror. */
export function checkCliConfig(text, where = "tofu CLI config") {
  const out = [];
  const t = stripComments(text);
  const pi = blocks(t).filter((b) => b.type === "provider_installation");
  if (pi.length !== 1) return [finding("cli-config", where, "expected one provider_installation block")];
  const inner = blocks(pi[0].body);
  for (const b of inner) {
    if (b.type !== "filesystem_mirror") out.push(finding("cli-config", where, `${b.type} is not allowed: providers come only from the local mirror`));
  }
  if (!inner.some((b) => b.type === "filesystem_mirror")) out.push(finding("cli-config", where, "a filesystem_mirror is required"));
  for (const b of blocks(t)) {
    if (!["provider_installation"].includes(b.type)) out.push(finding("cli-config", where, `${b.type} is not allowed in the gate's CLI config`));
  }
  return out;
}

function walk(dir, base, acc) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(base, full).split(sep).join("/");
    if (rel === "infra/spikes" || name === ".terraform") continue;
    if (statSync(full).isDirectory()) walk(full, base, acc);
    else acc.push(rel);
  }
  return acc;
}

/** Every check over a repo tree. */
export function checkTree(repo, cliConfigPath) {
  const paths = existsSync(join(repo, "infra")) ? walk(join(repo, "infra"), repo, []) : [];
  const read = (p) => ({ path: p, text: readFileSync(join(repo, p), "utf8") });
  const hcl = paths.filter((p) => /\.(tf|tfvars|hcl)$/.test(p)).map(read);
  const tf = hcl.filter((f) => f.path.endsWith(".tf"));
  const locks = hcl.filter((f) => f.path.endsWith(".terraform.lock.hcl"));
  const rootDirs = existsSync(join(repo, "infra/roots")) ? readdirSync(join(repo, "infra/roots")) : [];
  const toolsTable = readFileSync(join(repo, "development/scripts/lib/tools.table"), "utf8");
  const findings = [
    ...checkNames(tf),
    ...checkModuleCalls(tf),
    ...checkAccess(tf),
    ...checkBackends(tf, rootDirs),
    ...checkPrivate(hcl.filter((f) => !f.path.endsWith(".terraform.lock.hcl"))),
    ...checkLocks(locks, toolsTable, tf.filter((f) => placeOf(f.path).kind === "root")),
  ];
  if (cliConfigPath) findings.push(...checkCliConfig(readFileSync(cliConfigPath, "utf8"), cliConfigPath));
  return findings;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [repo, cli] = process.argv.slice(2);
  if (!repo) { console.error("usage: static-checks.mjs <repo-root> [<tofu-cli-config>] | --cli-config <file>"); process.exit(2); }
  const findings = repo === "--cli-config" ? checkCliConfig(readFileSync(cli, "utf8"), cli) : checkTree(repo, cli);
  for (const f of findings) console.log(`infra: ${f.rule}: ${f.where}: ${f.what}`);
  if (findings.length) process.exit(1);
  console.log("infra: static checks passed");
}
