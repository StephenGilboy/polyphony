// OPS-0005 PR 2: the recovery keys' own rules (D-397). The age encoding itself is held against
// age-encryption in edge/packages/backup/test/recovery-keys.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { SIGNERS, backupVariableProblems, componentSigningJwk, isIdentity, newIdentity, publicHalves, recipientEntry, recipientOf, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";

const owner = newIdentity();
const root = signingRootOf("staging", owner);
const recipients = JSON.stringify([recipientEntry("owner", owner), recipientEntry("github", newIdentity())]);
const keys = (current = publicHalves("staging", root)) => JSON.stringify({ current, accepted: [] });

test("given a pasted key with one character changed, cut off, in lower case or public, it isn't a recovery key", () => {
  assert.ok(isIdentity(owner));
  const last = owner.at(-1) === "Q" ? "P" : "Q";
  for (const bad of ["", owner.slice(0, -1), owner.slice(0, -1) + last, owner.toLowerCase(), `${owner} `, recipientOf(owner), undefined]) assert.equal(isIdentity(bad), false, String(bad).slice(0, 4));
});

test("security: given one Owner key, each environment and each component signs with a different key", () => {
  const xs = ["staging", "production"].flatMap((env) => publicHalves(env, signingRootOf(env, owner)).map((k) => k.x));
  assert.equal(new Set(xs).size, SIGNERS.length * 2);
  assert.notEqual(componentSigningJwk("staging", root, "fermata").x, componentSigningJwk("production", root, "fermata").x);
});

test("given a component's key, what it signs verifies with the public half in the variable", () => {
  const jwk = componentSigningJwk("staging", root, "motif-tonic");
  const half = publicHalves("staging", root).find((k) => k.component === "motif-tonic");
  const sig = sign(null, Buffer.from("index"), createPrivateKey({ key: jwk, format: "jwk" }));
  assert.ok(verify(null, Buffer.from("index"), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: half.x }, format: "jwk" }), sig));
  assert.equal(half.kid, jwk.kid);
});

test("given the secrets manifest, the signers are exactly the Workers with a backup-signing-key row, and the recovery file", () => {
  const { workers } = JSON.parse(readFileSync(new URL("../../../deploy/secrets.json", import.meta.url), "utf8"));
  const rows = Object.entries(workers).filter(([, r]) => r.some((x) => x.kind === "backup-signing-key")).map(([c]) => c);
  assert.deepEqual([...SIGNERS].sort(), [...rows, "recovery"].sort());
});

test("security: given public halves that aren't the root's, one missing, or a variable that doesn't read, the problem names variables and components only", () => {
  const check = (over) => backupVariableProblems({ env: "staging", recipients, verifyingKeys: keys(), root, ...over }).join("\n");
  assert.equal(check({}), "");
  assert.equal(check({ root: undefined }), "", "a job without the root checks the shape alone");
  assert.match(check({ env: "production" }), /don't belong together/);
  assert.match(check({ verifyingKeys: keys(publicHalves("staging", signingRootOf("staging", newIdentity()))) }), /don't belong together \(fermata, /);
  assert.match(check({ verifyingKeys: keys(publicHalves("staging", root).slice(1)), root: undefined }), /no key for fermata; run the bootstrap/);
  for (const bad of ["", "{}", "null", "[]"]) assert.match(check({ verifyingKeys: bad }), /VERIFYING_KEYS doesn't read/, bad);
  for (const bad of ["", "[]", "null", '{"length":2}', JSON.stringify([recipientEntry("owner", owner)])]) assert.match(check({ recipients: bad }), /RECIPIENTS doesn't read/, bad);
  const p = check({ root: "short-root" });
  assert.match(p, /SIGNING_ROOT is not set or isn't 32 bytes/);
  assert.ok(!p.includes("short-root"));
});
