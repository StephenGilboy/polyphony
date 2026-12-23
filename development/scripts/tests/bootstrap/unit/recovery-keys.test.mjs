// OPS-0005 PR 2: the recovery keys' own rules (D-397). The age encoding itself is held against
// age-encryption in edge/packages/backup/test/node/recovery-keys.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { SIGNERS, backupVariableProblems, componentSigningJwk, hasOlderKeys, hybridKeyProblem, isIdentity, newIdentity, parseRecipients, publicHalves, recipientEntry, recipientOf, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";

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

// OPS-0010 (D-437). Public halves of throwaway keys the standard age tool made.
const OLDER = [{ id: "owner-1", recipient: "age199xxekg67a0zmcd9wcgyjkykephk7xvgeqk98hyfqljxwpk7c3sssw09ad" }, { id: "github-1", recipient: "age1h2zmmzkr33y6cej60hn8frd69sqfjvu0ly4mw0j0ttpjert7dgls777gfl" }];

test("security: given recipients of the older kind, alone or beside a new one, or a new one with a character changed, the deploy's check refuses them, naming the variable and never the value", () => {
  const [newOwner, newGithub] = JSON.parse(recipients);
  const typo = newGithub.recipient.slice(0, -1) + (newGithub.recipient.at(-1) === "q" ? "p" : "q");
  assert.notEqual(parseRecipients(recipients), null);
  for (const bad of [OLDER, [newOwner, OLDER[1]], [OLDER[0], newGithub], [newOwner, { ...newGithub, recipient: typo }]]) {
    assert.equal(parseRecipients(JSON.stringify(bad)), null);
    const p = backupVariableProblems({ env: "staging", recipients: JSON.stringify(bad), verifyingKeys: keys(), root }).join("\n");
    assert.match(p, /^POLYPHONY_BACKUP_RECIPIENTS doesn't read/);
    assert.ok(!p.includes("age1"));
  }
});

test("given recipients, only two well-formed ones of the older kind are older keys to replace", () => {
  assert.equal(hasOlderKeys(JSON.stringify(OLDER)), true);
  const [newOwner, newGithub] = JSON.parse(recipients);
  for (const not of [recipients, JSON.stringify([OLDER[0]]), JSON.stringify([newOwner, OLDER[1]]), JSON.stringify([OLDER[0], newGithub]), JSON.stringify([OLDER[0], { ...OLDER[1], recipient: OLDER[1].recipient.slice(0, -1) }]), "[]", "null", "not json", undefined]) assert.equal(hasOlderKeys(not), false);
});

test("security: given a new key, it and what follows from it are fresh randomness: it asks for 32 bytes and takes nothing else", () => {
  const asked = [];
  const made = newIdentity((n) => (asked.push(n), Buffer.alloc(n, 7)));
  assert.deepEqual(asked, [32]);
  assert.equal(made, newIdentity(() => Buffer.alloc(32, 7)));
  assert.notEqual(newIdentity(), newIdentity());
  assert.equal(newIdentity.length, 0);
});

test("given a Node that makes no public half, or a wrong one, the problem names the Node this repo pins; given this one, there is none", () => {
  const pinned = readFileSync(new URL("../../../../../.node-version", import.meta.url), "utf8").trim();
  assert.equal(hybridKeyProblem(), null);
  for (const derive of [() => { throw new Error("Digest method not supported"); }, () => "age1pq1wrong"]) {
    const p = hybridKeyProblem(derive);
    assert.ok(p.includes(`Node ${pinned}`) && p.includes(process.version), p);
    assert.match(p, /nothing was changed/);
  }
});
