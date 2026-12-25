// INFRA-0004 (D-170, D-142, D-37): generated Worker secrets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  CLAIMS_SEED,
  LABELS,
  PRODUCTION_LABELS,
  base32Decode,
  base32Encode,
  pairKid,
  planGenerated,
  readManifest,
  sourceFingerprint,
  sourceFromMessage,
  totp,
} from "../../../deploy/lib/generated.mjs";

const PASS = "staging-passphrase-for-tests-only";
// Production's claims seed for these tests only (D-388): 32 bytes, unpadded base64url, made here so no file holds a key.
const SEED = Buffer.alloc(32, 7).toString("base64url");
const ROTATED_SEED = Buffer.alloc(32, 8).toString("base64url");

// RFC 5869, written out here independently of the module under test.
function hkdf(ikm, info, len) {
  const prk = createHmac("sha256", Buffer.alloc(32)).update(ikm).digest();
  let t = Buffer.alloc(0);
  const out = [];
  for (let i = 1; Buffer.concat(out).length < len; i++) {
    t = createHmac("sha256", prk).update(Buffer.concat([t, Buffer.from(info), Buffer.from([i])])).digest();
    out.push(t);
  }
  return Buffer.concat(out).subarray(0, len);
}

test("given RFC 6238's SHA-1 vectors, totp gives the published codes", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(totp(secret, 59, { digits: 8 }), "94287082");
  assert.equal(totp(secret, 1111111109, { digits: 8 }), "07081804");
  assert.equal(totp(secret, 1234567890, { digits: 8 }), "89005924");
  assert.equal(totp(secret, 2000000000, { digits: 8 }), "69279037");
  assert.equal(totp(secret, 59), "287082");
});

test("given base32, encode and decode round-trip (RFC 4648 alphabet, no padding)", () => {
  assert.equal(base32Encode(Buffer.from("foobar")), "MZXW6YTBOI");
  assert.deepEqual(base32Decode("MZXW6YTBOI"), Buffer.from("foobar"));
});

test("security: backup codes are never derived or generated outside Fermata (FER-0008, D-355): no label, no kind", () => {
  assert.deepEqual(Object.keys(LABELS), ["claims"]);
  assert.throws(() => readManifest({ workers: { fermata: [{ name: "OWNER_BACKUP_CODES", kind: "derived-backup-codes" }] } }), /unknown kind "derived-backup-codes"/);
});

// FER-0012 PR 4 (D-374): staging's TOTP secret is no longer derived from its passphrase.
test("security: the Owner TOTP secret is never derived (FER-0012, D-374): no totp label, no derived-totp kind, no derive function", async () => {
  assert.ok(!Object.hasOwn(LABELS, "totp"));
  assert.ok(!Object.values(LABELS).some((l) => /totp/.test(l)));
  assert.throws(() => readManifest({ workers: { fermata: [{ name: "TOTP_SECRET", kind: "derived-totp" }] } }), /unknown kind "derived-totp"/);
  const mod = await import("../../../deploy/lib/generated.mjs");
  assert.ok(!("deriveStagingTotpSecret" in mod));
});

const manifest = (workers) => readManifest({ workers });

test("given a manifest with an unknown kind or a bad name, it is refused", () => {
  assert.throws(() => manifest({ cadence: [{ name: "X", kind: "password" }] }), /unknown kind/);
  assert.throws(() => manifest({ cadence: [{ name: "lower", kind: "random32" }] }), /name/);
  assert.throws(() => manifest({ "Bad Name": [] }), /component/);
  assert.deepEqual(readManifest({ workers: {} }), { workers: {} });
});

let n = 0;
const gen = { random: (len) => Buffer.alloc(len, ++n) };
// What a run puts and refuses, without the fingerprints it would write.
const pp = (r) => ({ put: r.put, problems: r.problems });

test("given secrets already present, a later run puts nothing again", () => {
  const m = manifest({ fermata: [{ name: "DUPLICATE_KEY_PEPPER", kind: "random32" }, { name: "BACKUP_CODE_PEPPER", kind: "random32" }] });
  const r = planGenerated({ manifest: m, env: "staging", deployed: ["fermata"], existing: { fermata: ["DUPLICATE_KEY_PEPPER", "BACKUP_CODE_PEPPER"] }, passphrase: PASS, gen });
  assert.deepEqual(pp(r), { put: {}, problems: [] });
});

test("given a first deploy, each missing secret is generated once, and two peppers differ", () => {
  const m = manifest({ fermata: [{ name: "DUPLICATE_KEY_PEPPER", kind: "random32" }, { name: "BACKUP_CODE_PEPPER", kind: "random32" }] });
  const r = planGenerated({ manifest: m, env: "production", deployed: ["fermata"], existing: { fermata: ["DUPLICATE_KEY_PEPPER"] }, passphrase: undefined, gen });
  assert.deepEqual(Object.keys(r.put.fermata), ["BACKUP_CODE_PEPPER"]);
  assert.match(r.put.fermata.BACKUP_CODE_PEPPER, /^[A-Za-z0-9_-]{43}$/);
});

test("given a claim key pair missing everywhere, one Ed25519 pair is made: private to its holder, public to each verifier", () => {
  const m = manifest({
    cadence: [{ name: "CLAIM_SIGNING_KEY", kind: "ed25519-private", pair: "claim" }],
    echo: [{ name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
    tonic: [{ name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
  });
  const r = planGenerated({ manifest: m, env: "staging", existing: {}, deployed: ["cadence", "echo", "tonic"], passphrase: PASS, gen });
  assert.deepEqual(r.problems, []);
  const set = JSON.parse(r.put.echo.CLAIM_VERIFY_KEY);
  assert.deepEqual(Object.keys(set), ["keys"], "a verifier gets a JWK Set (CAD-0002, FU-331)");
  assert.equal(set.keys.length, 1);
  const pub = set.keys[0];
  assert.deepEqual(Object.keys(pub).sort(), ["crv", "kid", "kty", "x"]);
  assert.equal(pub.kty, "OKP");
  assert.equal(pub.crv, "Ed25519");
  assert.equal(pub.d, undefined, "the public side never carries the private key");
  assert.deepEqual(JSON.parse(r.put.tonic.CLAIM_VERIFY_KEY), set);
  const priv = JSON.parse(r.put.cadence.CLAIM_SIGNING_KEY);
  assert.deepEqual(Object.keys(priv).sort(), ["crv", "d", "kid", "kty", "x"]);
  assert.equal(priv.x, pub.x);
  assert.equal(priv.kid, pub.kid, "the holder signs with the kid every verifier knows");
  assert.equal(priv.kid, pairKid("claim", pub.x));
  assert.match(priv.kid, /^claim-[0-9a-f]{8}$/);
  assert.ok(priv.d);
});

test("a pair's kid fits the kid a Motif accepts (1-32 of [a-z0-9-]), so a long pair name is refused", () => {
  assert.match(pairKid("a".repeat(23), "x"), /^[a-z0-9-]{1,32}$/);
  assert.throws(() => manifest({ cadence: [{ name: "K", kind: "ed25519-private", pair: "a".repeat(24) }] }), /needs a pair name/);
});

test("given a private key present but a verifier missing its public key, it is a problem (write-only secrets can't be read back), not a new pair", () => {
  const m = manifest({
    cadence: [{ name: "CLAIM_SIGNING_KEY", kind: "ed25519-private", pair: "claim" }],
    echo: [{ name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
  });
  const r = planGenerated({ manifest: m, env: "staging", existing: { cadence: ["CLAIM_SIGNING_KEY"] }, deployed: ["cadence", "echo"], passphrase: PASS, gen });
  assert.deepEqual(r.put, {});
  assert.match(r.problems.join("\n"), /claim.*rotate/);
});

// FU-741: the launch run made production's claims pair and gave its public half only to the Workers it
// deployed; Echo never deploys to production (D-280), so every later run refused on Echo's missing half.
test("given a verifier this run doesn't deploy, it gets no half and its missing one is no problem; once deployed, it is", () => {
  const m = manifest({
    cadence: [{ name: "CLAIM_SIGNING_KEY", kind: "ed25519-private", pair: "claim" }, { name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
    echo: [{ name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
    tonic: [{ name: "CLAIM_VERIFY_KEY", kind: "ed25519-public", pair: "claim" }],
  });
  const deployed = ["cadence", "tonic"];
  const first = planGenerated({ manifest: m, env: "production", existing: {}, deployed, gen });
  assert.deepEqual(first.problems, []);
  assert.deepEqual(Object.keys(first.put).sort(), ["cadence", "tonic"], "no half for Echo, which isn't deployed");
  const existing = { cadence: ["CLAIM_SIGNING_KEY", "CLAIM_VERIFY_KEY"], tonic: ["CLAIM_VERIFY_KEY"] };
  assert.deepEqual(pp(planGenerated({ manifest: m, env: "production", existing, deployed, gen })), { put: {}, problems: [] }, "the second run");
  const joined = planGenerated({ manifest: m, env: "production", existing, deployed: [...deployed, "echo"], gen });
  assert.deepEqual(joined.put, {});
  assert.match(joined.problems.join("\n"), /echo\.CLAIM_VERIFY_KEY lacks its public key.*rotate/);
});

// INFRA-0006 (D-206): a Worker gets the environment's Subject pepper from the
// bootstrap, once, and never makes one of its own.
const PEPPER = JSON.parse(readFileSync(new URL("../../../../../crates/subject-id/vectors/subject-id.json", import.meta.url), "utf8")).accepted[0].pepper;

test("given a Worker whose row asks for the Subject pepper, the first deploy puts the environment's pepper, and a later one puts nothing", () => {
  const m = manifest({ fermata: [{ name: "SUBJECT_PEPPER", kind: "subject-pepper" }] });
  for (const env of ["staging", "production"]) {
    assert.deepEqual(pp(planGenerated({ manifest: m, env, deployed: ["fermata"], existing: {}, subjectPepper: PEPPER, gen })), { put: { fermata: { SUBJECT_PEPPER: PEPPER } }, problems: [] }, env);
    assert.deepEqual(pp(planGenerated({ manifest: m, env, deployed: ["fermata"], existing: { fermata: ["SUBJECT_PEPPER"] }, subjectPepper: PEPPER, gen })), { put: {}, problems: [] }, env);
  }
});

test("security: given a subject-pepper row and no pepper, or a malformed one, nothing is put and the problem names the variable, never the value", () => {
  const m = manifest({ fermata: [{ name: "SUBJECT_PEPPER", kind: "subject-pepper" }, { name: "BACKUP_CODE_PEPPER", kind: "random32" }] });
  for (const bad of [undefined, "", `${PEPPER}=`, PEPPER.slice(0, 42), ` ${PEPPER}`]) {
    const r = planGenerated({ manifest: m, env: "staging", deployed: ["fermata"], existing: {}, subjectPepper: bad, gen });
    assert.deepEqual(r.put, {});
    assert.match(r.problems.join(), /fermata\.SUBJECT_PEPPER: subject-pepper needs the environment's POLYPHONY_SUBJECT_PEPPER/);
    assert.ok(!r.problems.join().includes(PEPPER.slice(0, 20)), "a problem quotes the pepper");
  }
});

test("security: given a manifest row that would make a Subject pepper itself (random32 or any other kind), the manifest is refused", () => {
  for (const kind of ["random32", "owner-totp", "ed25519-private"]) {
    for (const name of ["SUBJECT_PEPPER", "FERMATA_SUBJECT_PEPPER"]) {
      assert.throws(() => manifest({ fermata: [{ name, kind, pair: "p" }] }), /a Subject pepper comes only from the bootstrap/, `${name} ${kind}`);
    }
  }
});

// TON-0005 PR 2 (D-328): staging's claims pair follows staging's state
// passphrase and is written on every run to its holder and to each verifier
// this run deploys, so a run that stopped halfway is healed by the next.
const CLAIMS = () =>
  manifest({
    cadence: [
      { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    ],
    "motif-echo": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
    "motif-tonic": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
  });
const ALL_PRESENT = { cadence: ["CADENCE_SIGNING_KEY", "CADENCE_VERIFYING_KEYS"], "motif-echo": ["CADENCE_VERIFYING_KEYS"], "motif-tonic": ["CADENCE_VERIFYING_KEYS"] };

/** The Ed25519 public x for a 32-byte seed, through Node's own PKCS8 import (independent of the module). */
function publicX(seed) {
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" }).export({ format: "jwk" }).x;
}

test("given staging, the claims pair is HKDF of the passphrase under its own label, written every run to the holder and each deployed verifier", () => {
  assert.equal(LABELS.claims, "polyphony/staging/claims/v1");
  const deployed = ["motif-echo", "motif-tonic", "cadence"];
  const first = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed, passphrase: PASS, gen });
  const again = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed, passphrase: PASS, gen });
  assert.deepEqual(first.problems, []);
  assert.deepEqual(again, first, "the same values every run, whatever is already there");
  const x = publicX(hkdf(PASS, LABELS.claims, 32));
  const kid = pairKid("claims", x);
  const priv = JSON.parse(first.put.cadence.CADENCE_SIGNING_KEY);
  assert.deepEqual({ ...priv, d: undefined }, { kty: "OKP", crv: "Ed25519", kid, x, d: undefined });
  const set = { keys: [{ kty: "OKP", crv: "Ed25519", kid, x }] };
  for (const c of deployed) assert.deepEqual(JSON.parse(first.put[c].CADENCE_VERIFYING_KEYS), set, c);
});

test("given staging and a held verifier, it gets nothing; the others still get the same pair", () => {
  const r = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed: ["motif-echo", "cadence"], passphrase: PASS, gen });
  assert.deepEqual(r.problems, []);
  assert.equal(r.put["motif-tonic"], undefined);
  assert.deepEqual(Object.keys(r.put).sort(), ["cadence", "motif-echo"]);
});

test("given a staging run that changes none of the pair's holders or verifiers, the pair isn't written again, and one changed Worker writes it to all", () => {
  const all = ["motif-echo", "cadence"];
  const liveSource = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: all, passphrase: PASS, gen }).source;
  const same = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed: all, current: all, liveSource, passphrase: PASS, gen });
  assert.deepEqual(pp(same), { put: {}, problems: [] });
  const one = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed: all, current: ["cadence"], liveSource, passphrase: PASS, gen });
  assert.deepEqual(Object.keys(one.put).sort(), ["cadence", "motif-echo"]);
  const missing = planGenerated({ manifest: CLAIMS(), env: "staging", existing: { ...ALL_PRESENT, "motif-echo": [] }, deployed: all, current: all, liveSource, passphrase: PASS, gen });
  assert.deepEqual(Object.keys(missing.put).sort(), ["cadence", "motif-echo"]);
});

test("security: given another passphrase, staging's claims pair is another pair", () => {
  const a = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: ["cadence"], passphrase: PASS, gen });
  const b = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: ["cadence"], passphrase: `${PASS}-rotated`, gen });
  assert.notEqual(JSON.parse(a.put.cadence.CADENCE_SIGNING_KEY).x, JSON.parse(b.put.cadence.CADENCE_SIGNING_KEY).x);
});

test("security: given staging without its passphrase, the claims pair is a problem and nothing is put", () => {
  const r = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: ["cadence", "motif-echo"], passphrase: undefined, gen });
  assert.deepEqual(r.put, {});
  assert.match(r.problems.join("\n"), /claims.*passphrase/);
  assert.doesNotMatch(r.problems.join("\n"), new RegExp(PASS));
});

// FUG-0011 PR 1 (D-388): production's claims pair is derived from the bootstrap's
// production-only seed under its own label, like staging's from its passphrase.
test("given production, the claims pair is HKDF of the seed's 32 bytes under production's own label, the same every run, written to the holder and each deployed verifier", () => {
  assert.equal(CLAIMS_SEED, "POLYPHONY_CLAIMS_SEED");
  assert.equal(PRODUCTION_LABELS.claims, "polyphony/production/claims/v1");
  const deployed = ["motif-tonic", "cadence"];
  const first = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed, claimsSeed: SEED, gen });
  const again = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed, claimsSeed: SEED, gen });
  assert.deepEqual(first.problems, []);
  assert.deepEqual(again, first, "the same values every run, whatever is already there");
  const x = publicX(hkdf(Buffer.from(SEED, "base64url"), PRODUCTION_LABELS.claims, 32));
  const kid = pairKid("claims", x);
  const priv = JSON.parse(first.put.cadence.CADENCE_SIGNING_KEY);
  assert.deepEqual({ ...priv, d: undefined }, { kty: "OKP", crv: "Ed25519", kid, x, d: undefined });
  const set = { keys: [{ kty: "OKP", crv: "Ed25519", kid, x }] };
  for (const c of deployed) assert.deepEqual(JSON.parse(first.put[c].CADENCE_VERIFYING_KEYS), set, c);
  assert.equal(first.put["motif-echo"], undefined, "Echo isn't deployed to production, so it gets nothing");
  // A signature by the private half verifies with the public set a Motif gets.
  const sig = sign(null, Buffer.from("claims"), createPrivateKey({ key: priv, format: "jwk" }));
  assert.ok(verify(null, Buffer.from("claims"), createPublicKey({ key: set.keys[0], format: "jwk" }), sig));
});

test("given a production run that changes none of the pair's users, the pair isn't written again; one new, changed or stale user writes it to all", () => {
  const all = ["motif-tonic", "cadence"];
  const liveSource = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: all, claimsSeed: SEED, gen }).source;
  const same = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed: all, current: all, liveSource, claimsSeed: SEED, gen });
  assert.deepEqual(pp(same), { put: {}, problems: [] });
  const changed = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed: all, current: ["cadence"], liveSource, claimsSeed: SEED, gen });
  assert.deepEqual(Object.keys(changed.put).sort(), ["cadence", "motif-tonic"]);
  const stale = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed: all, current: all, liveSource: { ...liveSource, "motif-tonic": "AAAAAAAAAAA" }, claimsSeed: SEED, gen });
  assert.deepEqual(Object.keys(stale.put).sort(), ["cadence", "motif-tonic"]);
  // The first run after PR 1: production's Cadence and Tonic hold a generated pair, and their live versions carry no claims fingerprint.
  const before = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed: all, current: all, liveSource: {}, claimsSeed: SEED, gen });
  assert.deepEqual(Object.keys(before.put).sort(), ["cadence", "motif-tonic"], "the generated pair is replaced by the derived one at once");
});

test("given a Motif that joins production later (Fugue, Antiphon, Repertoire), it gets the same public set its holder already signs with, and its holder needn't be redeployed (FU-743 doesn't apply)", () => {
  const m = manifest({ ...CLAIMS().workers, "motif-fugue": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }] });
  const earlier = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: ["motif-tonic", "cadence"], claimsSeed: SEED, gen });
  const later = planGenerated({ manifest: m, env: "production", existing: ALL_PRESENT, deployed: ["motif-fugue"], claimsSeed: SEED, gen });
  assert.deepEqual(later.problems, []);
  assert.deepEqual(Object.keys(later.put), ["motif-fugue"], "only the new Motif is written");
  assert.equal(later.put["motif-fugue"].CADENCE_VERIFYING_KEYS, earlier.put["motif-tonic"].CADENCE_VERIFYING_KEYS);
});

test("security: staging's and production's labels differ, so the same bytes as staging's passphrase and as production's seed make two different pairs", () => {
  assert.notEqual(PRODUCTION_LABELS.claims, LABELS.claims);
  const stg = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: ["cadence"], passphrase: SEED, gen });
  const prd = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: ["cadence"], claimsSeed: SEED, gen });
  assert.notEqual(JSON.parse(stg.put.cadence.CADENCE_SIGNING_KEY).x, JSON.parse(prd.put.cadence.CADENCE_SIGNING_KEY).x);
});

test("security: production never derives its pair from a state passphrase: with the passphrase and no seed, nothing is put", () => {
  const r = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: ["cadence", "motif-tonic"], passphrase: PASS, gen });
  assert.deepEqual(r.put, {});
  assert.match(r.problems.join("\n"), /POLYPHONY_CLAIMS_SEED/);
});

test("security: given production without its seed, or a malformed one, the pair is a problem naming the variable only, and nothing is put", () => {
  const padded = `${SEED}=`;
  const short = Buffer.alloc(31, 7).toString("base64url");
  const trailing = `${SEED.slice(0, 42)}B`; // non-zero trailing bits: not the round trip of 32 bytes
  for (const claimsSeed of [undefined, "", "not-a-seed", padded, short, trailing, Buffer.alloc(32, 7).toString("base64")]) {
    const r = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: ["cadence", "motif-tonic"], claimsSeed, gen });
    assert.deepEqual(r.put, {}, String(claimsSeed));
    assert.deepEqual(r.masks, [], String(claimsSeed));
    assert.match(r.problems.join("\n"), /pair claims: .*POLYPHONY_CLAIMS_SEED.*isn't 32 bytes of unpadded base64url/, String(claimsSeed));
    if (claimsSeed) assert.ok(!r.problems.join("\n").includes(claimsSeed), "the problem never quotes the value");
  }
});

test("given production's seed rotated by the bootstrap (--rotate claims), a run of the same commit writes the new pair to every user and skips none", () => {
  const all = ["motif-tonic", "cadence"];
  const live = planGenerated({ manifest: CLAIMS(), env: "production", existing: {}, deployed: all, claimsSeed: SEED, gen });
  const r = planGenerated({ manifest: CLAIMS(), env: "production", existing: ALL_PRESENT, deployed: all, current: all, liveSource: live.source, claimsSeed: ROTATED_SEED, gen });
  assert.deepEqual(Object.keys(r.put).sort(), ["cadence", "motif-tonic"]);
  for (const c of all) assert.notEqual(r.source[c], live.source[c], `${c}'s fingerprint changes, so its tagged version is redeployed`);
  assert.notEqual(JSON.parse(r.put.cadence.CADENCE_SIGNING_KEY).x, JSON.parse(live.put.cadence.CADENCE_SIGNING_KEY).x);
});

test("security: the derived pair's private value and every half written are listed to be masked, and only the kid is safe to show", () => {
  for (const [env, inputs] of [["production", { claimsSeed: SEED }], ["staging", { passphrase: PASS }]]) {
    const r = planGenerated({ manifest: CLAIMS(), env, existing: {}, deployed: ["motif-tonic", "cadence"], ...inputs, gen });
    const priv = JSON.parse(r.put.cadence.CADENCE_SIGNING_KEY);
    assert.ok(r.masks.includes(priv.d), env);
    assert.ok(r.masks.includes(r.put.cadence.CADENCE_SIGNING_KEY), env);
    for (const c of ["motif-tonic", "cadence"]) assert.ok(r.masks.includes(r.put[c].CADENCE_VERIFYING_KEYS), `${env}: ${c}`);
    assert.ok(!r.masks.some((m) => m === priv.kid), `${env}: the kid isn't masked`);
  }
});

test("given staging's derived claims pair, a signature by its private half verifies with the public set a verifier gets", () => {
  const r = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: ["cadence", "motif-echo"], passphrase: PASS, gen });
  const priv = createPrivateKey({ key: JSON.parse(r.put.cadence.CADENCE_SIGNING_KEY), format: "jwk" });
  const [pub] = JSON.parse(r.put["motif-echo"].CADENCE_VERIFYING_KEYS).keys;
  const msg = Buffer.from("claims");
  const sig = sign(null, msg, priv);
  assert.ok(verify(null, msg, createPublicKey({ key: { kty: pub.kty, crv: pub.crv, x: pub.x }, format: "jwk" }), sig));
  assert.ok(!verify(null, Buffer.from("other"), createPublicKey({ key: { kty: pub.kty, crv: pub.crv, x: pub.x }, format: "jwk" }), sig));
});

// FER-0007 PR 5 (D-330, D-34, D-36), FER-0012 PR 4 (D-374): the Owner's TOTP
// secret reaches Fermata. Each environment's is the bootstrap's random one,
// held back from every child process and read by the deploy itself.
const TOTP_ROW = [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }];
// A synthetic 160-bit base32 secret for these tests only, built in parts so the secrets scan never takes it for a key.
const PRODUCTION_TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");

test("given either environment, the Owner TOTP row puts the bootstrap's secret, and a later deploy puts nothing", () => {
  const m = manifest({ fermata: TOTP_ROW });
  for (const env of ["staging", "production"]) {
    const first = planGenerated({ manifest: m, env, deployed: ["fermata"], existing: {}, passphrase: PASS, ownerTotpSecret: PRODUCTION_TOTP, gen });
    assert.deepEqual(pp(first), { put: { fermata: { OWNER_TOTP_SECRET: PRODUCTION_TOTP } }, problems: [] }, env);
    assert.deepEqual(pp(planGenerated({ manifest: m, env, deployed: ["fermata"], existing: { fermata: ["OWNER_TOTP_SECRET"] }, liveSource: first.source, passphrase: PASS, ownerTotpSecret: PRODUCTION_TOTP, gen })), { put: {}, problems: [] }, env);
  }
});

test("security: given either environment without the bootstrap's secret, or one that isn't base32 of at least 128 bits, nothing is put and the problem names the variable, never the value", () => {
  const m = manifest({ fermata: [...TOTP_ROW, { name: "BACKUP_CODE_PEPPER", kind: "random32" }] });
  for (const env of ["staging", "production"]) {
    for (const bad of [undefined, "", PRODUCTION_TOTP.slice(0, 25), `${PRODUCTION_TOTP}1`, ` ${PRODUCTION_TOTP}`, PRODUCTION_TOTP.toLowerCase()]) {
      const r = planGenerated({ manifest: m, env, deployed: ["fermata"], existing: {}, passphrase: PASS, ownerTotpSecret: bad, gen });
      assert.deepEqual(r.put, {}, `${env} ${bad}`);
      assert.match(r.problems.join(), /fermata\.OWNER_TOTP_SECRET: owner-totp needs the deploy's POLYPHONY_OWNER_TOTP_SECRET/);
      assert.ok(!r.problems.join().includes(PRODUCTION_TOTP.slice(0, 12)), "a problem quotes the secret");
    }
  }
});

test("security: given staging with its passphrase but no Owner TOTP secret, nothing is derived from the passphrase in its place (D-374)", () => {
  const r = planGenerated({ manifest: manifest({ fermata: TOTP_ROW }), env: "staging", deployed: ["fermata"], existing: {}, passphrase: PASS, gen });
  assert.deepEqual(r.put, {});
  assert.match(r.problems.join(), /fermata\.OWNER_TOTP_SECRET: owner-totp needs the deploy's POLYPHONY_OWNER_TOTP_SECRET/);
  const retired = base32Encode(hkdf(PASS, ["polyphony", "staging", "totp", "v1"].join("/"), 20));
  assert.ok(!JSON.stringify(r).includes(retired), "the retired derived secret appears");
});

test("security: given a manifest row that would make the Owner TOTP secret any other way, the manifest is refused", () => {
  for (const kind of ["random32", "subject-pepper", "owner-email"]) {
    assert.throws(() => manifest({ fermata: [{ name: "OWNER_TOTP_SECRET", kind }] }), /OWNER_TOTP_SECRET.*owner-totp/, kind);
  }
});

test("given the committed secrets manifest, Fermata gets its Owner TOTP secret by the owner-totp kind", () => {
  const m = readManifest(JSON.parse(readFileSync(new URL("../../../deploy/secrets.json", import.meta.url), "utf8")));
  assert.deepEqual(m.workers.fermata.filter((r) => r.name === "OWNER_TOTP_SECRET"), TOTP_ROW);
});

// FER-0007 PR 6a/6b (FU-703, FU-605): a sourced value that changed under a Worker is put again.
const SOURCED_ROWS = manifest({
  fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }, { name: "LINK_PEPPER", kind: "random32" }, { name: "OWNER_EMAIL", kind: "owner-email" }],
  "motif-echo": [{ name: "ECHO_PEPPER", kind: "random32" }],
});
const PRESENT = { fermata: ["OWNER_TOTP_SECRET", "LINK_PEPPER", "OWNER_EMAIL"], "motif-echo": ["ECHO_PEPPER"] };
const OTHER_TOTP = ["JBSWY3DPEHPK3PXP", "JBSWY3DPEHPK3PXP"].join("");
const run = (o) => planGenerated({ manifest: SOURCED_ROWS, existing: PRESENT, deployed: ["fermata", "motif-echo"], current: ["fermata", "motif-echo"], ownerEmail: "owner@example.test", ownerTotpSecret: PRODUCTION_TOTP, gen, ...o });

test("given a Worker whose sourced values match its live fingerprint, nothing is put", () => {
  const live = run({ env: "staging", passphrase: PASS, existing: {} }).source;
  assert.deepEqual(Object.keys(live), ["fermata"], "only a Worker with sourced rows has a fingerprint");
  assert.match(live.fermata, /^[A-Za-z0-9_-]{11}$/);
  assert.deepEqual(pp(run({ env: "staging", passphrase: PASS, liveSource: live })), { put: {}, problems: [] });
});

test("given a staging state rotation (FER-0012 acceptance), the Owner's staging TOTP secret is unchanged: the next deploy puts nothing and keeps the fingerprint", () => {
  const live = run({ env: "staging", passphrase: PASS, existing: {} }).source;
  const r = run({ env: "staging", passphrase: `${PASS}-rotated`, liveSource: live });
  assert.deepEqual(pp(r), { put: {}, problems: [] });
  assert.equal(r.source.fermata, live.fermata);
});

test("given either environment's Owner TOTP secret rotated by the bootstrap (FU-703; --rotate owner-totp or owner-totp-staging), the next deploy puts it again", () => {
  const m = manifest({ fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }, { name: "LINK_PEPPER", kind: "random32" }] });
  for (const env of ["staging", "production"]) {
    const dep = (o) => planGenerated({ manifest: m, env, existing: { fermata: ["OWNER_TOTP_SECRET", "LINK_PEPPER"] }, deployed: ["fermata"], current: ["fermata"], passphrase: PASS, gen, ...o });
    const live = dep({ ownerTotpSecret: PRODUCTION_TOTP, existing: {} }).source;
    assert.deepEqual(pp(dep({ ownerTotpSecret: PRODUCTION_TOTP, liveSource: live })), { put: {}, problems: [] }, env);
    assert.deepEqual(pp(dep({ ownerTotpSecret: OTHER_TOTP, liveSource: live })), { put: { fermata: { OWNER_TOTP_SECRET: OTHER_TOTP } }, problems: [] }, env);
  }
});

test("security: given a live version with no fingerprint, or a malformed one, the sourced rows are put once, and never a random32 or owner-email row", () => {
  for (const liveSource of [{}, { fermata: "" }, { fermata: "not a fingerprint" }]) {
    const r = run({ env: "staging", passphrase: PASS, liveSource });
    assert.deepEqual(Object.keys(r.put), ["fermata"]);
    assert.deepEqual(Object.keys(r.put.fermata).sort(), ["OWNER_TOTP_SECRET"]);
  }
});

test("security: the fingerprint changes with any sourced value and never with a random32 or owner-email value", () => {
  const base = run({ env: "staging", passphrase: PASS, existing: {} }).source.fermata;
  assert.equal(run({ env: "staging", passphrase: PASS, existing: {}, ownerEmail: "other@example.test" }).source.fermata, base);
  assert.equal(run({ env: "staging", passphrase: PASS, existing: {}, gen: { random: (len) => Buffer.alloc(len, 7) } }).source.fermata, base);
  assert.equal(run({ env: "staging", passphrase: `${PASS}-rotated`, existing: {} }).source.fermata, base, "a passphrase rotation leaves it (D-374)");
  assert.notEqual(run({ env: "staging", passphrase: PASS, existing: {}, ownerTotpSecret: OTHER_TOTP }).source.fermata, base);
  assert.notEqual(sourceFingerprint([["A", "x"]]), sourceFingerprint([["A", "y"]]));
  assert.notEqual(sourceFingerprint([["A", "x"]]), sourceFingerprint([["B", "x"]]), "the row's name counts too");
  assert.equal(sourceFingerprint([]), null);
});

test("given a staging passphrase rotation, the claims pair goes again to every holder and verifier the run deploys, even when every one is current (D-332)", () => {
  const all = ["motif-echo", "cadence"];
  const live = planGenerated({ manifest: CLAIMS(), env: "staging", existing: {}, deployed: all, passphrase: PASS, gen }).source;
  const r = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed: all, current: all, liveSource: live, passphrase: `${PASS}-rotated`, gen });
  assert.deepEqual(Object.keys(r.put).sort(), ["cadence", "motif-echo"]);
  const one = planGenerated({ manifest: CLAIMS(), env: "staging", existing: ALL_PRESENT, deployed: all, current: all, liveSource: { ...live, "motif-echo": "AAAAAAAAAAA" }, passphrase: PASS, gen });
  assert.deepEqual(Object.keys(one.put).sort(), ["cadence", "motif-echo"], "one stale user writes the pair to all");
});

test("a version message's fingerprint reads only from a trailing ` src:<11 base64url>`", () => {
  assert.equal(sourceFromMessage("deploy 0123456789ab src:AbC_-12345x"), "AbC_-12345x");
  for (const m of ["deploy 0123456789ab", "deploy 0123456789ab (before its secrets)", "deploy src:short", "src:AbC_-12345x", "deploy src:AbC_-12345x extra", undefined, null]) assert.equal(sourceFromMessage(m), null, String(m));
});

// TON-0007 PR 1 (D-351): Tonic's own pair, `tonic-profile`. Holder and verifier
// are both Tonic; it is generated once in every environment, staging included
// (only `claims` is derived from the passphrase, D-328).
const PROFILE_PAIR = () =>
  manifest({
    "motif-tonic": [
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
      { name: "TONIC_SIGNING_KEY", kind: "ed25519-private", pair: "tonic-profile" },
      { name: "PUBLISH_VERIFYING_KEYS", kind: "ed25519-public", pair: "tonic-profile" },
    ],
    cadence: [
      { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    ],
  });

test("given Tonic's tonic-profile pair, every environment generates it once: Tonic gets the private key and its own public set under one kid", () => {
  for (const env of ["staging", "production"]) {
    const r = planGenerated({ manifest: PROFILE_PAIR(), env, existing: {}, deployed: ["motif-tonic", "cadence"], passphrase: PASS, claimsSeed: SEED, gen });
    assert.deepEqual(r.problems, [], env);
    const priv = JSON.parse(r.put["motif-tonic"].TONIC_SIGNING_KEY);
    const set = JSON.parse(r.put["motif-tonic"].PUBLISH_VERIFYING_KEYS);
    assert.match(priv.kid, /^tonic-profile-[0-9a-f]{8}$/, env);
    assert.deepEqual(set, { keys: [{ kty: "OKP", crv: "Ed25519", kid: priv.kid, x: priv.x }] }, env);
    // A signature by the private key verifies with the public set Tonic gets.
    const msg = Buffer.from("tonic-profile");
    const sig = sign(null, msg, createPrivateKey({ key: priv, format: "jwk" }));
    assert.ok(verify(null, msg, createPublicKey({ key: set.keys[0], format: "jwk" }), sig), env);
  }
});

test("security: given staging, tonic-profile is not derived from the passphrase, and once Tonic holds it, it is never written again", () => {
  const a = planGenerated({ manifest: PROFILE_PAIR(), env: "staging", existing: {}, deployed: ["motif-tonic"], passphrase: PASS, gen });
  const b = planGenerated({ manifest: PROFILE_PAIR(), env: "staging", existing: {}, deployed: ["motif-tonic"], passphrase: PASS, gen });
  assert.notEqual(JSON.parse(a.put["motif-tonic"].TONIC_SIGNING_KEY).x, JSON.parse(b.put["motif-tonic"].TONIC_SIGNING_KEY).x, "two first runs make two pairs: not derived");
  const held = { "motif-tonic": ["CADENCE_VERIFYING_KEYS", "TONIC_SIGNING_KEY", "PUBLISH_VERIFYING_KEYS"], cadence: ["CADENCE_SIGNING_KEY", "CADENCE_VERIFYING_KEYS"] };
  for (const env of ["staging", "production"]) {
    const r = planGenerated({ manifest: PROFILE_PAIR(), env, existing: held, deployed: ["motif-tonic"], current: ["motif-tonic", "cadence"], passphrase: PASS, gen });
    assert.equal(r.put["motif-tonic"]?.TONIC_SIGNING_KEY, undefined, env);
    assert.equal(r.put["motif-tonic"]?.PUBLISH_VERIFYING_KEYS, undefined, env);
  }
});

// CAD-0005 (FU-497): production's Fermata Turnstile secret is production's
// widget's, from production's state; staging keeps the committed test pair
// (D-267), so the row is production's only.
const TURNSTILE_ROW = [{ name: "TURNSTILE_SECRET", kind: "turnstile-secret" }];
// Synthetic widget secrets for these tests only, built in parts so the secrets scan never takes them for keys.
const WIDGET_SECRET = ["0x4AAAAAAA", "FixtureWidget", "Secret0001"].join("");
const ROTATED_SECRET = ["0x4AAAAAAA", "FixtureWidget", "Secret0002"].join("");

test("given production, the Turnstile row puts the widget's secret, a later deploy puts nothing, and a new widget secret is put again", () => {
  const m = manifest({ fermata: TURNSTILE_ROW });
  const first = planGenerated({ manifest: m, env: "production", deployed: ["fermata"], existing: {}, turnstileSecrets: { fermata: WIDGET_SECRET }, gen });
  assert.deepEqual(pp(first), { put: { fermata: { TURNSTILE_SECRET: WIDGET_SECRET } }, problems: [] });
  const again = planGenerated({ manifest: m, env: "production", deployed: ["fermata"], existing: { fermata: ["TURNSTILE_SECRET"] }, liveSource: first.source, turnstileSecrets: { fermata: WIDGET_SECRET }, gen });
  assert.deepEqual(pp(again), { put: {}, problems: [] });
  const rotated = planGenerated({ manifest: m, env: "production", deployed: ["fermata"], existing: { fermata: ["TURNSTILE_SECRET"] }, liveSource: first.source, turnstileSecrets: { fermata: ROTATED_SECRET }, gen });
  assert.deepEqual(pp(rotated), { put: { fermata: { TURNSTILE_SECRET: ROTATED_SECRET } }, problems: [] });
});

test("security: given two Workers with Turnstile rows (OVT-0007), each gets its own widget's secret and never the other's (D-46)", () => {
  const m = manifest({ fermata: TURNSTILE_ROW, overture: [{ name: "CHAT_TURNSTILE_SECRET", kind: "turnstile-secret" }] });
  const r = planGenerated({ manifest: m, env: "production", deployed: ["fermata", "overture"], existing: {}, turnstileSecrets: { fermata: WIDGET_SECRET, overture: ROTATED_SECRET }, gen });
  assert.deepEqual(pp(r), { put: { fermata: { TURNSTILE_SECRET: WIDGET_SECRET }, overture: { CHAT_TURNSTILE_SECRET: ROTATED_SECRET } }, problems: [] });
  const missing = planGenerated({ manifest: m, env: "production", deployed: ["fermata", "overture"], existing: {}, turnstileSecrets: { fermata: WIDGET_SECRET }, gen });
  assert.deepEqual(missing.put, {});
  assert.match(missing.problems.join(), /overture\.CHAT_TURNSTILE_SECRET: production's overture Turnstile secret \(the overture_turnstile_secret output\) is missing/);
});

test("given staging, the Turnstile row puts nothing and needs nothing: staging's pair is the committed test pair (D-267)", () => {
  const r = planGenerated({ manifest: manifest({ fermata: TURNSTILE_ROW }), env: "staging", deployed: ["fermata"], existing: {}, passphrase: PASS, turnstileSecrets: { fermata: WIDGET_SECRET }, gen });
  assert.deepEqual(pp(r), { put: {}, problems: [] });
});

test("security: given production without the widget's secret, a malformed one or a public test key, nothing is put and the problem never quotes the value", () => {
  const m = manifest({ fermata: [...TURNSTILE_ROW, { name: "BACKUP_CODE_PEPPER", kind: "random32" }] });
  const testSecret = ["1x", "0".repeat(31), "AA"].join("");
  for (const bad of [undefined, "", "short", `${WIDGET_SECRET} `, testSecret]) {
    const r = planGenerated({ manifest: m, env: "production", deployed: ["fermata"], existing: {}, turnstileSecrets: { fermata: bad }, gen });
    assert.deepEqual(r.put, {}, String(bad));
    assert.match(r.problems.join(), /fermata\.TURNSTILE_SECRET: production's fermata Turnstile secret/);
    assert.ok(!r.problems.join().includes("FixtureWidget") && !r.problems.join().includes(testSecret), "a problem quotes the secret");
  }
});

test("given the committed secrets manifest, Fermata gets its Turnstile secret by the turnstile-secret kind", () => {
  const m = readManifest(JSON.parse(readFileSync(new URL("../../../deploy/secrets.json", import.meta.url), "utf8")));
  assert.deepEqual(m.workers.fermata.filter((r) => r.name === "TURNSTILE_SECRET"), TURNSTILE_ROW);
});

// OPS-0005 PR 2 (D-397): each Worker's backup signing key, derived from the environment's signing root.
const BACKUP = () => readManifest({ workers: { fermata: [{ name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" }], "motif-tonic": [{ name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" }] } });

test("security: given the signing root, each Worker is put its own key alone, masked whole and by its private half; the same root puts nothing again, a new one puts every key", () => {
  const plan = (over) => planGenerated({ manifest: BACKUP(), env: "production", deployed: ["fermata", "motif-tonic"], backupSigningRoot: SEED, gen, ...over });
  const first = plan({});
  assert.deepEqual(first.problems, []);
  const jwks = ["fermata", "motif-tonic"].map((c) => JSON.parse(first.put[c].BACKUP_SIGNING_KEY));
  assert.notEqual(jwks[0].d, jwks[1].d);
  assert.match(jwks[1].kid, /^motif-tonic-[0-9a-f]{8}$/);
  for (const [i, c] of ["fermata", "motif-tonic"].entries()) for (const v of [jwks[i].d, first.put[c].BACKUP_SIGNING_KEY]) assert.ok(first.masks.includes(v), c);
  const live = { existing: { fermata: ["BACKUP_SIGNING_KEY"], "motif-tonic": ["BACKUP_SIGNING_KEY"] }, liveSource: first.source };
  assert.deepEqual(plan(live).put, {});
  assert.deepEqual(Object.keys(plan({ ...live, backupSigningRoot: Buffer.alloc(32, 9).toString("base64url") }).put), ["fermata", "motif-tonic"]);
});

test("security: given no signing root, or a malformed one, nothing is put and the problem names the variable only", () => {
  for (const backupSigningRoot of [undefined, "", "not-a-root"]) {
    const r = planGenerated({ manifest: BACKUP(), env: "staging", deployed: ["fermata"], backupSigningRoot, gen });
    assert.deepEqual([r.put, r.masks], [{}, []]);
    assert.match(r.problems.join("\n"), /fermata\.BACKUP_SIGNING_KEY: POLYPHONY_BACKUP_SIGNING_ROOT is not set/);
    if (backupSigningRoot) assert.ok(!r.problems.join("\n").includes(backupSigningRoot));
  }
});

// OPS-0005 PR 5 (D-399): the backup Worker's Backblaze key, from the environment's own secret.
const OUTSIDE = () => readManifest({ workers: { backup: [{ name: "OUTSIDE_KEY", kind: "backup-outside-key" }] } });
const ADD = `${"0a".repeat(12)}1:made-up`;

test("given the Backblaze key, the backup Worker is put it once, and a new one replaces it", () => {
  const plan = (over) => planGenerated({ manifest: OUTSIDE(), env: "production", deployed: ["backup"], backupOutsideKey: ADD, gen, ...over });
  const first = plan({});
  assert.deepEqual([first.problems, first.put], [[], { backup: { OUTSIDE_KEY: ADD } }]);
  const live = { existing: { backup: ["OUTSIDE_KEY"] }, liveSource: first.source };
  assert.deepEqual(plan(live).put, {});
  assert.deepEqual(plan({ ...live, backupOutsideKey: `${ADD}-2` }).put, { backup: { OUTSIDE_KEY: `${ADD}-2` } });
});

test("security: given no Backblaze key, half of one, or the account's master key, nothing is put and the problem names the variable only", () => {
  for (const backupOutsideKey of [undefined, "", "half-a-key", "0a0a0a0a0a0a:the-master-key"]) {
    const r = planGenerated({ manifest: OUTSIDE(), env: "staging", deployed: ["backup"], backupOutsideKey, gen });
    assert.deepEqual(r.put, {});
    assert.match(r.problems.join("\n"), /backup\.OUTSIDE_KEY: backup-outside-key needs the staging environment's POLYPHONY_BACKUP_OUTSIDE_KEY/);
    if (backupOutsideKey) assert.ok(!r.problems.join("\n").includes(backupOutsideKey));
  }
});
