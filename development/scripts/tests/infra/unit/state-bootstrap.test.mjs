// INFRA-0002: the state bootstrap's steps. Each root's credentials are fenced
// to its own bucket, and the bootstrap fails if they aren't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tokenPolicy, s3Credentials, bootstrap, plannedSteps, bucketName, tokenName, ROOTS } from "../../../infra/lib/state-bootstrap.mjs";

const ACCOUNT = "acct";
const GROUPS = [{ id: "g-write", name: "Workers R2 Storage Bucket Item Write" }, { id: "g-read", name: "Workers R2 Storage Bucket Item Read" }];

function stubApi() {
  const buckets = new Set();
  const tokens = new Map();
  let n = 0;
  return {
    buckets, tokens,
    permissionGroups: async () => GROUPS,
    getBucket: async (b) => buckets.has(b),
    createBucket: async (b) => { buckets.add(b); },
    findToken: async (name) => (tokens.has(name) ? { id: tokens.get(name).id } : null),
    createToken: async ({ name, policies }) => { const t = { id: `id-${++n}`, value: `value-${n}`, policies }; tokens.set(name, t); return t; },
  };
}

// S3 stub: a credential reads a bucket iff its token's policy names it, and
// writes it iff that policy is the read-write group. `objects` holds keys.
function stubS3(api, { leak, writeLeak, objects = new Set() } = {}) {
  const policyFor = (creds, bucket) => {
    for (const t of api.tokens.values()) {
      if (t.id !== creds.accessKeyId) continue;
      if (Object.keys(t.policies[0].resources).some((r) => r.endsWith(`_default_${bucket}`))) return t.policies[0];
    }
    return null;
  };
  return {
    objects,
    canRead: async (creds, bucket) => Boolean((leak && leak(creds, bucket)) || policyFor(creds, bucket)),
    canWrite: async (creds, bucket) => Boolean((writeLeak && writeLeak(creds, bucket)) || policyFor(creds, bucket)?.permission_groups[0].id === "g-write"),
    hasObject: async (creds, bucket, key) => Boolean(policyFor(creds, bucket)) && objects.has(`${bucket}/${key}`),
  };
}

// An S3 client that reaches nothing: every request is refused.
const refusingS3 = { canRead: async () => false, canWrite: async () => false, hasObject: async () => false };

// ---------------------------------------------------------------- security

test("security: given a root, its token policy names exactly its own bucket", () => {
  for (const root of ROOTS) {
    for (const [mode, group] of [["readWrite", "g-write"], ["readOnly", "g-read"]]) {
      const p = tokenPolicy({ accountId: ACCOUNT, root, mode, permissionGroups: GROUPS });
      assert.equal(p.length, 1);
      assert.deepEqual(Object.keys(p[0].resources), [`com.cloudflare.edge.r2.bucket.${ACCOUNT}_default_polyphony-tfstate-${root}`]);
      assert.deepEqual(p[0].permission_groups, [{ id: group }]);
    }
  }
});

test("security: given a staging credential that can read production's bucket, the bootstrap fails", async () => {
  const api = stubApi();
  const s3 = stubS3(api, { leak: (c, b) => c.accessKeyId === "id-1" && b === "polyphony-tfstate-production" });
  await assert.rejects(bootstrap({ api, s3, accountId: ACCOUNT }), /not fenced: polyphony-tfstate-staging can read polyphony-tfstate-production/);
});

test("security: given a token that exists but whose credentials weren't passed in, the bootstrap fails rather than skip the fence check", async () => {
  const api = stubApi();
  const s3 = stubS3(api);
  await bootstrap({ api, s3, accountId: ACCOUNT });
  await assert.rejects(bootstrap({ api, s3, accountId: ACCOUNT }), /exists but its credentials weren't given/);
});

test("security: given a bootstrap run, its log holds no token value, S3 secret or passphrase", async () => {
  const api = stubApi();
  const lines = [];
  const out = await bootstrap({ api, s3: stubS3(api), accountId: ACCOUNT, log: (l) => lines.push(l) });
  const log = lines.join("\n");
  for (const root of ROOTS) {
    assert.ok(!log.includes(out[root].passphrase));
    assert.ok(!log.includes(out[root].readWrite.secretAccessKey));
  }
  for (const t of api.tokens.values()) assert.ok(!log.includes(t.value));
});

test("security: given an S3 client that is refused everything, the bootstrap fails rather than report a fence", async () => {
  const api = stubApi();
  await assert.rejects(bootstrap({ api, s3: refusingS3, accountId: ACCOUNT }), /polyphony-tfstate-staging can't read its own bucket polyphony-tfstate-staging/);
});

test("security: given a read-only credential that can write its own bucket, the bootstrap fails", async () => {
  const api = stubApi();
  const s3 = stubS3(api, { writeLeak: (c, b) => c.accessKeyId === "id-2" && b === "polyphony-tfstate-staging" });
  await assert.rejects(bootstrap({ api, s3, accountId: ACCOUNT }), /polyphony-tfstate-staging-readonly can write polyphony-tfstate-staging/);
});

test("security: given a root whose state already exists and no passphrase passed in, the bootstrap refuses to mint a new one", async () => {
  const api = stubApi();
  const s3 = stubS3(api);
  const first = await bootstrap({ api, s3, accountId: ACCOUNT });
  s3.objects.add("polyphony-tfstate-production/production.tfstate");
  const known = { ...first, production: { ...first.production, passphrase: undefined } };
  await assert.rejects(bootstrap({ api, s3, accountId: ACCOUNT, known }), /production\.tfstate already exists; pass production's passphrase/);
  const again = await bootstrap({ api, s3, accountId: ACCOUNT, known: first });
  assert.equal(again.production.passphrase, first.production.passphrase);
});

// -------------------------------------------------------------- acceptance

test("given an R2 token, its S3 credentials are its id and the SHA-256 of its value", () => {
  assert.deepEqual(s3Credentials({ id: "abc", value: "v" }), { accessKeyId: "abc", secretAccessKey: createHash("sha256").update("v").digest("hex") });
});

test("given three roots, each gets its own bucket, a read-write and a read-only token, and a passphrase", async () => {
  const api = stubApi();
  const out = await bootstrap({ api, s3: stubS3(api), accountId: ACCOUNT });
  assert.deepEqual([...api.buckets].sort(), ROOTS.map(bucketName).sort());
  assert.deepEqual([...api.tokens.keys()].sort(), ROOTS.flatMap((r) => [tokenName(r, "readWrite"), tokenName(r, "readOnly")]).sort());
  for (const r of ROOTS) assert.ok(Buffer.from(out[r].passphrase, "base64").length === 32);
});

test("given everything exists and its credentials are passed in, a second bootstrap creates nothing", async () => {
  const api = stubApi();
  const s3 = stubS3(api);
  const first = await bootstrap({ api, s3, accountId: ACCOUNT });
  const tokensBefore = api.tokens.size;
  const second = await bootstrap({ api, s3, accountId: ACCOUNT, known: first });
  assert.equal(api.tokens.size, tokensBefore);
  for (const r of ROOTS) { assert.deepEqual(second[r].created, []); assert.equal(second[r].passphrase, first[r].passphrase); }
});

test("given --dry-run, the steps name buckets and tokens and no secret", () => {
  const s = plannedSteps().join("\n");
  assert.match(s, /ensure bucket polyphony-tfstate-shared/);
  assert.match(s, /ensure token polyphony-tfstate-staging-readonly \(Workers R2 Storage Bucket Item Read, polyphony-tfstate-staging only\)/);
});
