// INFRA-0002: the infra step's static checks, on a copy of the repo's infra/
// with one thing changed per scenario. Security scenarios first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTree, checkCliConfig } from "../../../infra/lib/static-checks.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const MIRROR_CONFIG = 'provider_installation {\n  filesystem_mirror {\n    path    = "/x/providers"\n    include = ["registry.opentofu.org/cloudflare/cloudflare"]\n  }\n}\n';

function tree() {
  const t = mkdtempSync(join(tmpdir(), "infra-static-"));
  cpSync(join(REPO, "infra"), join(t, "infra"), { recursive: true, filter: (p) => !p.includes(`${"/"}spikes`) && !p.endsWith(".terraform") });
  mkdirSync(join(t, "development/scripts/lib"), { recursive: true });
  cpSync(join(REPO, "development/scripts/lib/tools.table"), join(t, "development/scripts/lib/tools.table"));
  return t;
}
const edit = (t, p, fn) => writeFileSync(join(t, p), fn(readFileSync(join(t, p), "utf8")));
const add = (t, p, text) => { mkdirSync(dirname(join(t, p)), { recursive: true }); writeFileSync(join(t, p), text); };
const rules = (t) => checkTree(t).map((f) => `${f.rule}: ${f.where}: ${f.what}`);
function expectRule(t, rule, re) {
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.ok(got.some((g) => g.startsWith(`${rule}:`) && (!re || re.test(g))), `expected a ${rule} finding${re ? ` matching ${re}` : ""}, got:\n${got.join("\n") || "(none)"}`);
}
const resource = (type, label, attr, value) => `\nresource "${type}" "${label}" {\n  account_id = var.account_id\n  ${attr} = "${value}"\n}\n`;

// ---------------------------------------------------------------- security

test("security: given an account id written into a root, the gate fails naming it private", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + '\nlocals {\n  acct = "' + "ab12".repeat(8) + '"\n}\n');
  expectRule(t, "private", /32-hex/);
});

test("security: given an obviously fake fixture id (30 zeros and two hex digits), the gate allows it", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + '\nlocals {\n  fixture = "' + "0".repeat(30) + '0a"\n}\n');
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => g.startsWith("private")), []);
});

test("security: given an email address in the configuration, the gate fails naming it private", () => {
  const t = tree();
  edit(t, "infra/roots/staging/terraform.tfvars", (s) => s + 'owner = "someone' + "@" + 'example.com"\n');
  expectRule(t, "private", /email/);
});

test("security: given a default on a private variable, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s.replace('variable "zone_id" {', 'variable "zone_id" {\n  default = "x"'));
  expectRule(t, "private", /no default/);
});

test("security: given a private variable not marked sensitive, the gate fails", () => {
  const t = tree();
  add(t, "infra/roots/staging/extra.tf", 'variable "visitor_allowlist" {\n  type = list(string)\n}\n');
  expectRule(t, "private", /sensitive = true/);
});

test("security: given the account id set in a tfvars file, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/production/terraform.tfvars", (s) => s + 'account_id = "x"\n');
  expectRule(t, "private", /TF_VAR_account_id/);
});

test("security: given a backend without use_lockfile, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/production/backend.tf", (s) => s.replace(/\n\s*use_lockfile\s*=\s*true/, ""));
  expectRule(t, "backend", /use_lockfile/);
});

test("security: given a backend that carries its endpoint or a key in the file, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/shared/backend.tf", (s) => s.replace('region                      = "auto"', 'region = "auto"\n    access_key = "k"'));
  expectRule(t, "backend", /access_key must come from the environment/);
});

test("security: given an encryption block without enforced, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/backend.tf", (s) => s.replace(/(plan \{[^}]*?)\n\s*enforced\s*=\s*true/, "$1"));
  expectRule(t, "encryption", /plan \{ enforced = true \}/);
});

test("security: given the unencrypted method in a root, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/backend.tf", (s) => s.replace('method "aes_gcm" "state" {', 'method "unencrypted" "off" {}\n\n    method "aes_gcm" "state" {'));
  expectRule(t, "encryption", /unencrypted/);
});

test("security: given a pbkdf2 passphrase that isn't var.state_passphrase, the gate fails", () => {
  const t = tree();
  for (const root of ["staging", "production", "shared"]) edit(t, `infra/roots/${root}/backend.tf`, (s) => s.replace("passphrase = var.state_passphrase", 'passphrase = "a-literal-passphrase-123"'));
  expectRule(t, "encryption", /passphrase = var\.state_passphrase is required/);
});

test("security: given roots whose backend or encryption blocks differ beyond the root name, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/production/backend.tf", (s) => s.replace("skip_s3_checksum            = true", "skip_s3_checksum            = false"));
  expectRule(t, "same-backend", /production/);
});

test("security: given a lock file whose provider hash isn't the pinned one, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/shared/.terraform.lock.hcl", (s) => s.replace(/zh:e/, "zh:f"));
  expectRule(t, "locks", /exactly the four provider sha256/);
});

test("security: given a root without its lock file, the gate fails", () => {
  const t = tree();
  rmSync(join(t, "infra/roots/production/.terraform.lock.hcl"));
  expectRule(t, "locks", /missing/);
});

test("security: given a CLI config that allows a direct or network install, the check fails", () => {
  const direct = MIRROR_CONFIG.replace("  }\n}\n", "  }\n  direct {}\n}\n");
  assert.ok(checkCliConfig(direct).some((f) => /direct is not allowed/.test(f.what)));
  const network = MIRROR_CONFIG.replace("  }\n}\n", '  }\n  network_mirror {\n    url = "https://example.test/"\n  }\n}\n');
  assert.ok(checkCliConfig(network).some((f) => /network_mirror is not allowed/.test(f.what)));
  assert.ok(checkCliConfig('host "registry.opentofu.org" {\n  services = {}\n}\n' + MIRROR_CONFIG).some((f) => /host is not allowed/.test(f.what)));
  assert.deepEqual(checkCliConfig(MIRROR_CONFIG), []);
});

// -------------------------------------------------------------- acceptance

test("given the repo as committed, the static checks pass", () => {
  const t = tree();
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got, []);
});

for (const bad of ["polyphony-cadence-prod", "polyphony-Cadence-staging", "polyphony-ca-dence-staging", "cadence-staging", "polyphony-cadence-production"]) {
  test(`given a staging resource named ${bad}, the gate fails on the naming rule`, () => {
    const t = tree();
    edit(t, "infra/roots/staging/main.tf", (s) => s + resource("cloudflare_r2_bucket", "x", "name", bad));
    expectRule(t, "naming", new RegExp(bad));
  });
}

test("given a well-named staging resource, the naming rule passes it", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + resource("cloudflare_r2_bucket", "x", "name", "polyphony-cadence-staging"));
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => g.startsWith("naming")), []);
});

test("given a shared-root resource that doesn't end in -shared, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/shared/main.tf", (s) => s + resource("cloudflare_workers_kv_namespace", "x", "title", "polyphony-cadence-staging"));
  expectRule(t, "naming", /root shared/);
});

test("given a module that hard-codes a name, the gate fails", () => {
  const t = tree();
  edit(t, "infra/modules/storage/main.tf", (s) => s + resource("cloudflare_queue", "x", "queue_name", "polyphony-cadence-staging"));
  expectRule(t, "naming", /queue_name/);
});

test("given a Cloudflare resource type the naming rule hasn't reviewed, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + resource("cloudflare_hyperdrive_config", "x", "name", "polyphony-cadence-staging"));
  expectRule(t, "naming", /reviewed list/);
});

test("given production calling the access module, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/production/main.tf", (s) => s + '\nmodule "access" {\n  source = "../../modules/access"\n}\n');
  expectRule(t, "access-staging-only", /production/);
});

test("given staging calling the access module, the gate allows it", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + '\nmodule "access" {\n  source = "../../modules/access"\n}\n');
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => /access|same-modules/.test(g)), []);
});

// INFRA-0007 (D-280): staging's mail capture rule is staging's own, like access.
test("security: given production calling the mail capture module, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/production/main.tf", (s) => s + '\nmodule "mail_capture" {\n  source = "../../modules/mail-capture"\n}\n');
  expectRule(t, "mail-capture-staging-only", /production/);
});

test("security: given staging or production calling the observability module, the gate fails: the account-wide alerts are the shared root's alone", () => {
  for (const root of ["staging", "production"]) {
    const t = tree();
    edit(t, `infra/roots/${root}/main.tf`, (s) => s + '\nmodule "observability" {\n  source = "../../modules/observability"\n}\n');
    expectRule(t, "observability-shared-only", new RegExp(root));
  }
});

test("given the shared root calling the observability module, the gate allows it", () => {
  const t = tree();
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => /observability|same-modules/.test(g)), []);
});

test("given staging calling the mail capture module, the gate allows it: it is staging's own", () => {
  const t = tree();
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => /mail-capture|same-modules/.test(g)), []);
});

test("given a mail capture rule named outside the naming template, the gate fails", () => {
  const t = tree();
  edit(t, "infra/modules/mail-capture/main.tf", (s) => s.replace('name     = "polyphony-${var.component}-${var.environment}"', 'name     = "capture"'));
  expectRule(t, "naming", /cloudflare_email_routing_rule/);
});

// FU-635 (D-365): a zone has one http_ratelimit entry point, and the free
// plan one rule; staging and production can share the zone, so only
// production declares it (staging's Cadence is behind Access).
test("security: given staging calling the rate limit module, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s + '\nmodule "rate_limit" {\n  source = "../../modules/rate-limit"\n}\n');
  expectRule(t, "rate-limit-production-only", /staging/);
});

test("given production calling the rate limit module, the gate allows it: it is production's own", () => {
  const t = tree();
  const got = rules(t);
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got.filter((g) => /rate-limit|same-modules/.test(g)), []);
});

test("given a rate limit ruleset named outside the naming template, the gate fails", () => {
  const t = tree();
  edit(t, "infra/modules/rate-limit/main.tf", (s) => s.replace('name        = "polyphony-${var.component}-${var.environment}"', 'name        = "default"'));
  expectRule(t, "naming", /cloudflare_ruleset/);
});

test("given production calling a module staging doesn't, the gate fails: they share modules", () => {
  const t = tree();
  edit(t, "infra/roots/production/main.tf", (s) => s + '\nmodule "email" {\n  source = "../../modules/email"\n}\n');
  expectRule(t, "same-modules", /email/);
});

test("given a fourth root, the gate fails: the roots are staging, production and shared", () => {
  const t = tree();
  cpSync(join(t, "infra/roots/staging"), join(t, "infra/roots/dev"), { recursive: true });
  expectRule(t, "roots", /dev/);
});

test("given each root, its state bucket and key are its own", () => {
  const t = tree();
  edit(t, "infra/roots/staging/backend.tf", (s) => s.replace('bucket                      = "polyphony-tfstate-staging"', 'bucket                      = "polyphony-tfstate-production"'));
  expectRule(t, "backend", /bucket must be polyphony-tfstate-staging/);
});

test("given a root pinning another tofu or provider version than tools.table, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/backend.tf", (s) => s.replace('required_version = "1.13.11"', 'required_version = ">= 1.13"'));
  expectRule(t, "locks", /required_version/);
});

// ------------------------------------------------- INFRA-0005: Access rules

const ACCESS = "infra/modules/access/main.tf";

test("security: given an Access policy that bypasses, admits everyone or admits any valid service token, the gate fails", () => {
  for (const [from, to] of [
    ['decision   = "non_identity"', 'decision   = "bypass"'],
    ["{ service_token = { token_id", "{ everyone = {}, service_token = { token_id"],
    ["{ service_token = { token_id", "{ any_valid_service_token = {}, service_token = { token_id"],
  ]) {
    const t = tree();
    edit(t, ACCESS, (s) => { assert.ok(s.includes(from), from); return s.replace(from, to); });
    expectRule(t, "access", /bypass|everyone|any_valid_service_token/);
  }
});

test("security: given Managed OAuth or a preflight bypass on the Access application, the gate fails", () => {
  for (const extra of ["  oauth_configuration = { enabled = true }\n", "  options_preflight_bypass = true\n"]) {
    const t = tree();
    edit(t, ACCESS, (s) => s.replace('  app_launcher_visible = false\n', `  app_launcher_visible = false\n${extra}`));
    expectRule(t, "access", /oauth_configuration|options_preflight_bypass/);
  }
});

test("security: given the Access application without prevent_destroy, or any prevent_destroy = false, the gate fails", () => {
  let t = tree();
  edit(t, ACCESS, (s) => s.replace("prevent_destroy = true", "prevent_destroy = false"));
  expectRule(t, "access", /prevent_destroy/);
  t = tree();
  edit(t, ACCESS, (s) => s.replace("    prevent_destroy = true\n", ""));
  expectRule(t, "access", /prevent_destroy/);
});

test("security: given a token replaced by anything but its own generation, or kept from replacement, the gate fails", () => {
  for (const [from, to] of [
    ["replace_triggered_by  = [terraform_data.generation[each.key]]", 'replace_triggered_by  = [terraform_data.generation["ci"]]'],
    ["replace_triggered_by  = [terraform_data.generation[each.key]]", "replace_triggered_by  = [terraform_data.generation[each.key], cloudflare_zero_trust_access_policy.owner]"],
    ["    create_before_destroy = true\n    replace_triggered_by", "    prevent_destroy = true\n    replace_triggered_by"],
  ]) {
    const t = tree();
    edit(t, ACCESS, (s) => { assert.ok(s.includes(from), from); return s.replace(from, to); });
    expectRule(t, "access", /replace_triggered_by|create_before_destroy|prevent_destroy/);
  }
});

test("security: given an owner-email variable in the staging root that isn't sensitive, the gate fails", () => {
  const t = tree();
  edit(t, "infra/roots/staging/main.tf", (s) => s.replace(/(variable "access_owner_emails" \{[^}]*?)  sensitive   = true\n/, "$1"));
  expectRule(t, "private", /access_owner_emails/);
});

test("given the committed Access module, its policies and its alert follow the naming rule", () => {
  const t = tree();
  const got = rules(t).filter((g) => g.startsWith("naming:") || g.startsWith("access:"));
  rmSync(t, { recursive: true, force: true });
  assert.deepEqual(got, []);
});

test("given a notification policy whose name breaks the rule, the gate fails", () => {
  const t = tree();
  edit(t, ACCESS, (s) => s.replace('"polyphony-${var.component}expiry-${var.environment}"', '"expiry-alert"'));
  expectRule(t, "naming", /expiry-alert/);
});
