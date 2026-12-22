// The recovery keys and what follows from them (OPS-0005; D-397). Pure apart
// from randomness, which the caller can pass in. Read by the bootstrap, which
// makes the keys, and by the deploy, which derives each Worker's signing key.
//
//   recovery key   an age X25519 key, "AGE-SECRET-KEY-1...": it opens copies.
//                  The Owner's is shown once and stored nowhere; GitHub's is
//                  the environment secret POLYPHONY_RECOVERY_KEY.
//   recipient      its public half, "age1...": Workers seal copies to it.
//   signing root   32 bytes derived from the Owner's key, so that key alone can
//                  check copies as well as open them.
//   component key  the Ed25519 key a component signs its copies' index with,
//                  derived from the root. Unapproved jobs hold public halves only.
//
// The age encoding (Bech32) is written out here because the bootstrap runs on
// the Owner's machine before anything is installed, and no package's code
// should see his key. edge/packages/backup's tests hold it against
// age-encryption itself.
import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes } from "node:crypto";
import { parsePepper } from "../../deploy/lib/subject.mjs";

export const RECOVERY_KEY = "POLYPHONY_RECOVERY_KEY";
export const SIGNING_ROOT = "POLYPHONY_BACKUP_SIGNING_ROOT";
export const RECIPIENTS = "POLYPHONY_BACKUP_RECIPIENTS";
export const VERIFYING_KEYS = "POLYPHONY_BACKUP_VERIFYING_KEYS";
export const RECOVERY_ENVIRONMENTS = ["staging", "production"];
/** What signs: each Worker with a backup-signing-key row in deploy/secrets.json, and the recovery file. */
export const SIGNERS = Object.freeze(["fermata", "motif-fugue", "motif-repertoire", "motif-tonic", "recovery"]);

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const SECRET_HRP = "age-secret-key-";
const PUBLIC_HRP = "age";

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

/** The 32 bytes `text` encodes under `hrp`, or null (another kind of key, a typo, a cut-off paste). */
function decode(hrp, text) {
  if (!text.startsWith(`${hrp}1`)) return null;
  const words = [...text.slice(hrp.length + 1)].map((ch) => CHARSET.indexOf(ch));
  if (words.length !== 58 || words.includes(-1) || checksum(hrp, words) !== 1) return null;
  const bytes = Buffer.from(regroup(words.slice(0, 52), 5, 8).slice(0, 32));
  return encode(hrp, bytes) === text ? bytes : null;
}

const pkcs8 = (oid, seed) => createPrivateKey({ key: Buffer.concat([Buffer.from(`302e020100300506032b65${oid}04220420`, "hex"), seed]), format: "der", type: "pkcs8" });
const ED25519 = "70";
const X25519 = "6e";

export const newIdentity = (random = randomBytes) => encode(SECRET_HRP, random(32)).toUpperCase();

function identityBytes(text) {
  return typeof text === "string" && text === text.toUpperCase() ? decode(SECRET_HRP, text.toLowerCase()) : null;
}

export const isIdentity = (text) => identityBytes(text) !== null;

function bytesOf(identity) {
  const b = identityBytes(identity);
  if (b === null) throw new Error("not a recovery key");
  return b;
}

/** A recovery key's public half ("age1..."). */
export function recipientOf(identity) {
  const { x } = createPublicKey(pkcs8(X25519, bytesOf(identity))).export({ format: "jwk" });
  return encode(PUBLIC_HRP, Buffer.from(x, "base64url"));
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

/** POLYPHONY_BACKUP_RECIPIENTS: [{ id, recipient }], one for the Owner's key and one for GitHub's; null when it doesn't read. */
export function parseRecipients(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const holds = (holder) => v.filter((r) => typeof r?.id === "string" && r.id.startsWith(`${holder}-`) && typeof r.recipient === "string" && decode(PUBLIC_HRP, r.recipient) !== null).length === 1;
  return Array.isArray(v) && v.length === 2 && holds("owner") && holds("github") ? v : null;
}

// The bootstrap alone keeps values that are there, so these need the runbook first.
const WAY_OUT = "see development/runbooks/bootstrap.md, The recovery keys (D-397)";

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
