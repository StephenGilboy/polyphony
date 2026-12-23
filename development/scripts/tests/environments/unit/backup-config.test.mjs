// OPS-0005 PR 3: what the deploy tells each data Worker about its own copy
// ({{backup-settings}}) and the backup Worker about checking one
// ({{backup-verifying-keys}}), and who may bind a Backup entrypoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { BACKUP_ENTRYPOINT, VAR_PLACEHOLDERS, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { planWranglerCall } from "../../../environments/lib/guard.mjs";
import { liveComponentsFor } from "../../../deploy/lib/workers.mjs";
import { BACKUP_ENV, BACKUP_FACTS, COMMIT, RECIPIENTS, VERIFYING_KEYS } from "./backup-fixture.mjs";
import { FUGUE_OWN } from "./fugue-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const D1 = "11111111-2222-4333-8444-555555555555";
const KV = "0123456789abcdef0123456789abcdef";
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const FRAME = JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work.", source: "https://forge.example.org/robin/polyphony" });
const facts = (over = {}) => ({ ...BACKUP_FACTS, ownerSubjectId: `${"FixtureOwnerSubject".padEnd(42, "_")}A`, tonicFrame: FRAME, fugueConfig: JSON.stringify(FUGUE_OWN), storage: { d1: { tonic: D1 }, kv: { tonic: KV } }, ...over });
const read = (component) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${component}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
const rules = (component, c) => checkWorker(component, c, STAGING_ONLY).findings.map((f) => f.rule);

test("given the recipients and the commit, a data Worker's BACKUP_SETTINGS names the commit, both public halves and each store by the id the deploy bound", () => {
  assert.deepEqual(VAR_PLACEHOLDERS["{{backup-settings}}"], ["staging", "production"]);
  const r = deployConfigFor("motif-tonic", "staging", read("motif-tonic"), SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  const level = r.value.env.staging;
  const settings = JSON.parse(level.vars.BACKUP_SETTINGS);
  assert.deepEqual(Object.keys(settings).sort(), ["commit", "recipients", "resources"]);
  assert.equal(settings.commit, COMMIT);
  assert.deepEqual(settings.recipients, RECIPIENTS.map(({ id, recipient }) => ({ id, recipient })));
  const bound = [...(level.d1_databases ?? []).map((b) => [b.binding, b.database_id]), ...(level.kv_namespaces ?? []).map((b) => [b.binding, b.id]), ...(level.r2_buckets ?? []).map((b) => [b.binding, b.bucket_name])];
  assert.ok(bound.length > 0);
  assert.deepEqual(settings.resources, Object.fromEntries(bound));
  assert.ok(!JSON.stringify(settings).includes("{{"));
});

test("security: given missing or malformed recipients, or no full commit, the deploy refuses, naming the variable and never the value", () => {
  const older = { ...RECIPIENTS[1], recipient: "age199xxekg67a0zmcd9wcgyjkykephk7xvgeqk98hyfqljxwpk7c3sssw09ad" }; // a throwaway key of the older kind (D-437)
  for (const bad of [undefined, "", "not json", "[]", JSON.stringify([RECIPIENTS[0]]), JSON.stringify([RECIPIENTS[0], older]), JSON.stringify([{ ...RECIPIENTS[0], recipient: older.recipient }, older]), JSON.stringify([{ ...RECIPIENTS[0], recipient: "age1leaky" }, RECIPIENTS[1]])]) {
    const r = deployConfigFor("motif-tonic", "staging", read("motif-tonic"), SAMPLE_HOSTS, facts({ backupRecipients: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_BACKUP_RECIPIENTS/);
    assert.doesNotMatch(r.reason, /leaky|age1/);
  }
  for (const bad of [undefined, "", "main", COMMIT.slice(1), `${COMMIT}0`, COMMIT.toUpperCase()]) {
    const r = deployConfigFor("motif-tonic", "staging", read("motif-tonic"), SAMPLE_HOSTS, facts({ commit: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /GITHUB_SHA/);
  }
});

// OPS-0010 (D-437): a public half is 1,959 characters, and a Worker variable holds 5 KB.
// fills-every-worker.test.mjs holds every real config under the limit.
test("given settings too large for a Worker variable, the deploy refuses, naming the variable and the limit, never a value", () => {
  const c = read("motif-tonic");
  c.env.staging.r2_buckets = Array.from({ length: 30 }, (_, i) => ({ binding: `BUCKET_${i}`, bucket_name: `made-up-bucket-with-a-long-name-${i}` }));
  const r = deployConfigFor("motif-tonic", "staging", c, SAMPLE_HOSTS, facts());
  assert.equal(r.ok, false);
  assert.match(r.reason, /BACKUP_SETTINGS.* 5000 /);
  assert.doesNotMatch(r.reason, /age1|made-up/);
});

test("given the verifying keys, the backup Worker gets them and its own bucket; without them the deploy refuses, naming the variable", () => {
  for (const env of ["staging", "production"]) {
    const r = deployConfigFor("backup", env, read("backup"), SAMPLE_HOSTS, facts());
    assert.ok(r.ok, `${env}: ${r.reason}`);
    assert.deepEqual(JSON.parse(r.value.env[env].vars.BACKUP_VERIFYING_KEYS), VERIFYING_KEYS);
    assert.deepEqual(r.value.env[env].r2_buckets, [{ binding: "COPIES", bucket_name: `polyphony-backup-${env}` }]);
    for (const bad of [undefined, "", "not json", "{}"]) {
      const no = deployConfigFor("backup", env, read("backup"), SAMPLE_HOSTS, facts({ backupVerifyingKeys: bad }));
      assert.equal(no.ok, false, String(bad));
      assert.match(no.reason, /POLYPHONY_BACKUP_VERIFYING_KEYS/);
    }
  }
});

test("given the guard, the backup facts come from the deploy job's environment", () => {
  const env = {
    ...BACKUP_ENV,
    POLYPHONY_STAGING_HOST: "staging.example.net", POLYPHONY_STAGING_ZONE: "example.net", POLYPHONY_PRODUCTION_HOST: "example.net", POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture", POLYPHONY_SITE_NAME: "Fixture Site", POLYPHONY_OWNER_EMAIL: "owner@example.net", POLYPHONY_OWNER_SUBJECT_ID: "A".repeat(43),
    POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net", POLYPHONY_LICENCE_HOLDER: "Robin Fixture", POLYPHONY_CONTENT_LICENCE: "CC BY-NC-SA 4.0", POLYPHONY_LICENCE_REQUEST_POINTER: "https://example.net/licence",
  };
  const r = planWranglerCall(["deploy", "--env", "production"], env, { workerDir: join(REPO, "edge/workers/motif-tonic") });
  assert.ok(r.ok, r.reason);
  assert.deepEqual([r.commit, r.backupRecipients, r.backupVerifyingKeys], [COMMIT, BACKUP_FACTS.backupRecipients, BACKUP_FACTS.backupVerifyingKeys]);
});

test("security: given any Worker but backup binding a Backup entrypoint, or backup binding any other, the check refuses it; the repo's own pass", () => {
  assert.deepEqual(rules("backup", read("backup")), []);
  assert.deepEqual(rules("cadence", read("cadence")), []);

  const cadence = read("cadence");
  cadence.env.staging.services.push({ binding: "FERMATA_COPY", service: "polyphony-fermata-staging", entrypoint: BACKUP_ENTRYPOINT });
  assert.ok(rules("cadence", cadence).includes("backup-entrypoint"));

  for (const entrypoint of [undefined, "TonicMotif", "backup"]) {
    const backup = read("backup");
    const tonic = backup.env.staging.services.find((s) => s.service === "polyphony-motif-tonic-staging");
    if (entrypoint === undefined) delete tonic.entrypoint;
    else tonic.entrypoint = entrypoint;
    const found = rules("backup", backup);
    assert.ok(found.includes("backup-entrypoint") && found.includes("motif-binder"), `${entrypoint}: ${found.join(", ")}`);
  }
});

test("given the backup Worker, it has no route in any environment, and the privacy notice doesn't name it yet", () => {
  const c = read("backup");
  for (const level of [c, c.env.staging, c.env.production]) assert.deepEqual([level.routes, level.route, level.assets].filter((x) => x !== undefined && x.length !== 0), []);
  assert.deepEqual(liveComponentsFor(["backup", "cadence", "mail-capture"]), ["cadence"]);
});
