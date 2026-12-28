// The recovery keys and what follows from them (OPS-0005; D-397, D-437). Pure
// apart from randomness, which the caller can pass in. Read by the bootstrap,
// which makes the keys, and by the deploy, which derives each Worker's signing
// key.
//
//   recovery key   an age post-quantum hybrid key (ML-KEM-768 with X25519),
//                  "AGE-SECRET-KEY-PQ-1...": it opens copies. The Owner's is
//                  shown once and stored nowhere; GitHub's is the environment
//                  secret POLYPHONY_RECOVERY_KEY, as JSON with their ids:
//                  {"current":{id,identity},"accepted":[{id,identity}]}. New
//                  copies are sealed to the current one; an accepted one still
//                  opens the copies made before it was replaced.
//   recipient      its public half, "age1pq1...": Workers seal copies to it.
//                  One of the older kind (X25519 alone, "age1...") is refused.
//   signing root   32 bytes derived from the Owner's key, so that key alone can
//                  check copies as well as open them.
//   component key  the Ed25519 key a component signs its copies' index with,
//                  derived from the root. Unapproved jobs hold public halves only.
//
// The age encoding (Bech32) and key format (https://c2sp.org/age) are written
// out here because the bootstrap runs on the Owner's machine before anything
// is installed, and no package's code should see his key.
// edge/packages/backup's tests hold them against age-encryption itself.
import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parsePepper } from "../../deploy/lib/subject.mjs";

export const RECOVERY_KEY = "POLYPHONY_RECOVERY_KEY";
export const SIGNING_ROOT = "POLYPHONY_BACKUP_SIGNING_ROOT";
export const RECIPIENTS = "POLYPHONY_BACKUP_RECIPIENTS";
export const VERIFYING_KEYS = "POLYPHONY_BACKUP_VERIFYING_KEYS";
export const RECOVERY_ENVIRONMENTS = ["staging", "production"];
/** What signs: each Worker with a backup-signing-key row in deploy/secrets.json, and the recovery file. */
export const SIGNERS = Object.freeze(["fermata", "motif-fugue", "motif-repertoire", "motif-tonic", "recovery"]);

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const SECRET_HRP = "age-secret-key-pq-";
const PUBLIC_HRP = "age1pq";
const SEED_BYTES = 32;
const ML_KEM_PUBLIC_BYTES = 1184;
const X25519_BYTES = 32;

function checksum(hrp, words) {
  let c = 1;
  for (const w of [...[...hrp].map((h) => h.charCodeAt(0) >> 5), 0, ...[...hrp].map((h) => h.charCodeAt(0) & 31), ...words]) {
    const top = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ w;
    for (const [i, g] of [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].entries()) if ((top >>> i) & 1) c ^= g;
  }
  return c;
}

/** Bits regrouped from `from` to `to` wide, zero-padded at the end. */
function regroup(values, from, to) {
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const v of values) {
    acc = ((acc << from) | v) & 0xfff;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & ((1 << to) - 1));
    }
  }
  if (bits > 0) out.push((acc << (to - bits)) & ((1 << to) - 1));
  return out;
}

function encode(hrp, bytes) {
  const words = regroup(bytes, 8, 5);
  const sum = checksum(hrp, [...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  return `${hrp}1${[...words, ...[25, 20, 15, 10, 5, 0].map((s) => (sum >>> s) & 31)].map((w) => CHARSET[w]).join("")}`;
}

/** The `size` bytes `text` encodes under `hrp`, or null (another kind of key, a typo, a cut-off paste). */
function decode(hrp, text, size) {
  if (!text.startsWith(`${hrp}1`)) return null;
  const words = [...text.slice(hrp.length + 1)].map((ch) => CHARSET.indexOf(ch));
  if (words.length !== Math.ceil((size * 8) / 5) + 6 || words.includes(-1) || checksum(hrp, words) !== 1) return null;
  const bytes = Buffer.from(regroup(words.slice(0, -6), 5, 8).slice(0, size));
  return encode(hrp, bytes) === text ? bytes : null;
}

const pkcs8 = (oid, seed) => createPrivateKey({ key: Buffer.concat([Buffer.from(`302e020100300506032b65${oid}04220420`, "hex"), seed]), format: "der", type: "pkcs8" });
const ED25519 = "70";
const X25519 = "6e";
/** An ML-KEM-768 private key from its 64-byte seed. */
const mlKem768 = (seed) => createPrivateKey({ key: Buffer.concat([Buffer.from("3054020100300b0609608648016503040402" + "04428040", "hex"), seed]), format: "der", type: "pkcs8" });

export const newIdentity = (random = randomBytes) => encode(SECRET_HRP, random(SEED_BYTES)).toUpperCase();

function identityBytes(text) {
  return typeof text === "string" && text === text.toUpperCase() ? decode(SECRET_HRP, text.toLowerCase(), SEED_BYTES) : null;
}

export const isIdentity = (text) => identityBytes(text) !== null;

function bytesOf(identity) {
  const b = identityBytes(identity);
  if (b === null) throw new Error("not a recovery key");
  return b;
}

/** A recovery key's public half ("age1pq1..."): the ML-KEM-768 public key, then the X25519 one, both from the key's 32 bytes. */
export function recipientOf(identity) {
  const seeds = createHash("shake256", { outputLength: 64 + X25519_BYTES }).update(bytesOf(identity)).digest();
  const mlKem = createPublicKey(mlKem768(seeds.subarray(0, 64))).export({ format: "der", type: "spki" });
  const { x } = createPublicKey(pkcs8(X25519, seeds.subarray(64))).export({ format: "jwk" });
  return encode(PUBLIC_HRP, Buffer.concat([mlKem.subarray(-ML_KEM_PUBLIC_BYTES), Buffer.from(x, "base64url")]));
}

// A throwaway key whose bytes are 0 to 31, and the SHA-256 of the public half `age-keygen -y` 1.4.0 gives for it.
const KNOWN_KEY = () => Buffer.from(Array.from({ length: SEED_BYTES }, (_, i) => i));
const KNOWN_RECIPIENT_SHA256 = "e1704ce7caadaa4e436845c280d1527742f46a8af62d934c41b60c624e7cb185";

/** Why this Node can't make recovery keys, or null: an older one has no ML-KEM or no SHAKE-256 (D-437). */
export function hybridKeyProblem(derive = recipientOf) {
  let made;
  try {
    made = createHash("sha256").update(derive(newIdentity(KNOWN_KEY))).digest("hex");
  } catch {
    // Said below, in our own words.
  }
  if (made === KNOWN_RECIPIENT_SHA256) return null;
  const pinned = readFileSync(new URL("../../../../.node-version", import.meta.url), "utf8").trim();
  return `this Node (${process.version}) can't make the post-quantum recovery keys, so nothing was changed; use Node ${pinned}, which the repo pins (D-437)`;
}

const short = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);

/** What a Worker seals to: { id, recipient }. holder: "owner" or "github". */
export function recipientEntry(holder, identity) {
  const recipient = recipientOf(identity);
  return { id: `${holder}-${short(recipient)}`, recipient };
}

const hkdf = (key, label) => Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), label, 32));

/** The environment's signing root from the Owner's recovery key, unpadded base64url. */
export function signingRootOf(env, ownerIdentity) {
  return hkdf(bytesOf(ownerIdentity), `polyphony/${env}/backup-signing-root/v1`).toString("base64url");
}

/** The refusal for a missing or malformed signing root: names the variable, never a value. */
export const SIGNING_ROOT_PROBLEM = `${SIGNING_ROOT} is not set or isn't 32 bytes of unpadded base64url; run the bootstrap (D-397)`;

/** The release dry run's public stand-in for it (D-373), never a real root. */
export const SIGNING_ROOT_STAND_IN = Buffer.alloc(32, 0x3d).toString("base64url");

/** Whether a signing root is well formed, as the bootstrap writes it. */
export const isSigningRoot = (text) => parsePepper(text) !== null;

/** A component's signing key as a private JWK with its kid: { kty, crv, kid, x, d }. */
export function componentSigningJwk(env, root, component) {
  const bytes = parsePepper(root);
  if (bytes === null) throw new Error(SIGNING_ROOT_PROBLEM);
  const { x, d } = pkcs8(ED25519, hkdf(bytes, `polyphony/${env}/backup-signing/${component}/v1`)).export({ format: "jwk" });
  return { kty: "OKP", crv: "Ed25519", kid: `${component}-${short(x)}`, x, d };
}

/** Every signer's public half, for POLYPHONY_BACKUP_VERIFYING_KEYS' "current". */
export function publicHalves(env, root) {
  return SIGNERS.map((component) => {
    const { kid, x } = componentSigningJwk(env, root, component);
    return { component, kid, x };
  });
}

/** POLYPHONY_BACKUP_VERIFYING_KEYS: { current, accepted }, each a list of { component, kid, x }; null when it doesn't read. */
export function parseVerifyingKeys(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const isList = (l) => Array.isArray(l) && l.every((k) => ["component", "kid", "x"].every((n) => typeof k?.[n] === "string"));
  return isList(v?.current) && isList(v?.accepted) ? { current: v.current, accepted: v.accepted } : null;
}

/**
 * POLYPHONY_BACKUP_RECIPIENTS: [{ id, recipient }], one for the Owner's key and one for GitHub's; null when it
 * doesn't read, or holds a key of the older kind: a copy sealed to both kinds is only as strong as the older (D-437).
 */
export function parseRecipients(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const holds = (holder) => v.filter((r) => typeof r?.id === "string" && r.id.startsWith(`${holder}-`) && typeof r.recipient === "string" && decode(PUBLIC_HRP, r.recipient, ML_KEM_PUBLIC_BYTES + X25519_BYTES) !== null).length === 1;
  return Array.isArray(v) && v.length === 2 && holds("owner") && holds("github") ? v : null;
}

// The bootstrap alone keeps values that are there, so these need the runbook first.
const WAY_OUT = "see development/runbooks/bootstrap.md, The recovery keys (D-397)";

/** What POLYPHONY_RECOVERY_KEY holds for one key that nothing has replaced yet. */
export const recoveryKeySecret = (identity) => JSON.stringify({ current: { id: recipientEntry("github", identity).id, identity }, accepted: [] });

/** GitHub's recovery keys as the secret holds them, the current one first, each { id, identity }; null when it doesn't read. */
export function parseRecoveryKeys(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(v?.accepted)) return null;
  const keys = [v.current, ...v.accepted].map((k) => ({ id: k?.id, identity: k?.identity }));
  return keys.every((k) => isIdentity(k.identity) && recipientEntry("github", k.identity).id === k.id) ? keys : null;
}

/** Why the secret with GitHub's recovery key can't open the copies that are made now, or null. Never says the key. */
export function recoveryKeyProblem(secret, recipients) {
  if (typeof secret !== "string" || secret === "") return `${RECOVERY_KEY} is not set, so no copy can be opened; ${WAY_OUT}`;
  const keys = parseRecoveryKeys(secret);
  if (keys === null) return `${RECOVERY_KEY} doesn't hold a whole recovery key, so no copy can be opened; ${WAY_OUT}`;
  const { id, recipient } = recipientEntry("github", keys[0].identity);
  if ((parseRecipients(recipients) ?? []).some((r) => r.id === id && r.recipient === recipient)) return null;
  return `${RECOVERY_KEY} isn't the key that ${RECIPIENTS} names, so it can't open the copies made now; ${WAY_OUT}`;
}

/**
 * What is wrong with an environment's backup variables, naming variables
 * only: they must read, and name every signer. With the signing root (the
 * deploying jobs), the public halves must also be the root's own, or every
 * copy a Worker signs would be refused.
 */
export function backupVariableProblems({ env, recipients, verifyingKeys, root }) {
  const problems = [];
  if (parseRecipients(recipients) === null) problems.push(`${RECIPIENTS} doesn't read; ${WAY_OUT}`);
  const keys = parseVerifyingKeys(verifyingKeys);
  if (keys === null) return [...problems, `${VERIFYING_KEYS} doesn't read; ${WAY_OUT}`];
  const missing = SIGNERS.filter((c) => !keys.current.some((k) => k.component === c));
  if (missing.length) problems.push(`${VERIFYING_KEYS} has no key for ${missing.join(", ")}; run the bootstrap, which asks for the saved recovery key (D-397)`);
  if (root === undefined) return problems;
  if (!isSigningRoot(root)) return [...problems, SIGNING_ROOT_PROBLEM];
  const own = publicHalves(env, root);
  const wrong = keys.current.filter((k) => !own.some((o) => o.component === k.component && o.kid === k.kid && o.x === k.x));
  if (wrong.length) problems.push(`${VERIFYING_KEYS} and ${SIGNING_ROOT} don't belong together (${wrong.map((k) => k.component).join(", ")}); ${WAY_OUT}`);
  return problems;
}
