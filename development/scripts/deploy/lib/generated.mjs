// Generated Worker secrets (INFRA-0004; D-47, D-37, D-142, D-170). Pure apart
// from randomness, which the caller can pass in. The manifest
// (development/scripts/deploy/secrets.json) lists, per Worker, the secrets the
// deploy makes; a secret already present is never put again (Worker secrets
// are write-only, so presence is all we can see).
//   random32              32 random bytes, base64url (a pepper)
//   fugue-cursor-keys     Fugue's Feed cursor keys (FUG-0011, FU-360): the
//                         current key only, {"current":{"kid","secret"},
//                         "accepted":[]}, its secret 32 random bytes in
//                         base64url and its kid FUGUE_CURSOR_KID; made once,
//                         like a pepper (rotating it is FU-218's step)
//   ed25519-private       one key pair per `pair`: the private JWK, with its
//                         kid, to its holder ({kty,crv,kid,x,d})
//   ed25519-public        the same pair's public key to each verifier, as a
//                         JWK Set with the same kid ({"keys":[{kty,crv,kid,x}]})
//                         (CAD-0002, FU-331: the shapes Cadence and Motifs read)
//   subject-pepper        the environment's Subject pepper, made by the
//                         bootstrap (D-206), from POLYPHONY_SUBJECT_PEPPER;
//                         the only kind a Subject pepper row may have, so no
//                         Worker ever makes one of its own (INFRA-0006)
//   owner-totp            the Owner's starting TOTP secret (FER-0007,
//                         D-330, D-374): on each environment the
//                         bootstrap's random POLYPHONY_OWNER_TOTP_SECRET,
//                         base32 of at least 128 bits, never derived, so a
//                         staging state rotation leaves it alone; the only
//                         kind an OWNER_TOTP_SECRET row may have
//   owner-email           the Owner's email, from the deploy's
//                         POLYPHONY_OWNER_EMAIL (FER-0004), already checked
//                         against the pepper and the Owner SubjectId by
//                         config.mjs's checkJob (D-206)
//   repertoire-config     Repertoire's Library config (REP-0007): the
//                         Owner's POLYPHONY_REPERTOIRE_CONFIG secret composed
//                         and judged by environments/lib/repertoire.mjs
//                         (Repertoire's own loader); it holds the Owner's
//                         private terms (D-347), so it is a Worker secret,
//                         never a var; each environment has its own (D-400)
//   backup-signing-key    the private JWK a Worker signs its copies' index with
//                         (OPS-0005, D-397): derived for that Worker alone from
//                         the environment's POLYPHONY_BACKUP_SIGNING_ROOT
//   backup-outside-key    the backup Worker's Backblaze key (OPS-0005, D-399),
//                         from POLYPHONY_BACKUP_OUTSIDE_KEY, made by
//                         backup/outside-store.sh: it can add files to one
//                         bucket and hide them, nothing else
// Each environment's TOTP secret is random, from the bootstrap. Backup codes are
// made only by Fermata, on the Owner's Grants page (FER-0008, D-355).
// The claims pair (D-328, TON-0005, D-388) is the one pair not generated once:
// staging's is derived from staging's state passphrase, production's from the
// bootstrap's production-only POLYPHONY_CLAIMS_SEED, each under its own label,
// and written to the holder and each verifier the run deploys whenever the run
// changes any of them (D-332), so rotating the passphrase or the seed rotates
// it on the next deploy that changes one, a Motif added later gets the same
// pair, and a run that stopped halfway (its Worker left untagged) is put right
// by the next run of the same commit.
// Sourced rows (FER-0007 PR 6a, FU-703, FU-605) are those whose value comes
// from outside the deploy and can change under a Worker that holds it:
// owner-totp, turnstile-secret, the claims pair, repertoire-config,
// backup-signing-key and backup-outside-key. Each
// Worker's tagged version message carries `src:<fp>`, a fingerprint of its
// sourced values (sourceFingerprint); when the live one is missing or
// differs, the Worker's sourced rows are put again. owner-email is not
// sourced: it is low-entropy, and a fingerprint of it would confirm a guess.
// A Library config is low-entropy too (a guessed term list could be
// confirmed), so a Worker holding a repertoire-config row gets a *keyed*
// fingerprint instead (keyedSourceFingerprint, REP-0007): an HMAC under a key
// derived from the environment's own secret, so a fingerprint read from a
// version message confirms nothing. Every other Worker keeps the plain one.
import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { parsePepper } from "./subject.mjs";
import { ADD_KEY, isOutsideKey } from "../../backup/lib/outside-key.mjs";
import { SIGNING_ROOT_PROBLEM, componentSigningJwk, isSigningRoot } from "../../backup/lib/recovery-keys.mjs";
import { turnstileKeyProblem } from "../../environments/lib/rules.mjs";

// Staging's old TOTP label is retired (FER-0012, D-374): never reuse it (retired-totp-label.test.mjs).
export const LABELS = { claims: "polyphony/staging/claims/v1" };
/** Production's labels (D-388): never staging's, so the same bytes can't make both environments' keys. */
export const PRODUCTION_LABELS = Object.freeze({ claims: "polyphony/production/claims/v1" });
/** The pair each environment derives (D-328, D-388): staging's from its state passphrase, production's from POLYPHONY_CLAIMS_SEED; every other pair is generated once. */
export const DERIVED_PAIR = "claims";
/** Production's claims seed (D-388): 32 random bytes, unpadded base64url, from the bootstrap; held back from every child process. */
export const CLAIMS_SEED = "POLYPHONY_CLAIMS_SEED";
/** The kid of the Feed cursor key the deploy makes (fugue-cursor-keys): a later rotation adds another kid beside it. */
export const FUGUE_CURSOR_KID = "cursor-1";
export const KINDS = ["random32", "ed25519-private", "ed25519-public", "subject-pepper", "owner-email", "owner-totp", "turnstile-secret", "fugue-cursor-keys", "repertoire-config", "backup-signing-key", "backup-outside-key"];
// turnstile-secret (CAD-0005, FU-497; per Worker since OVT-0007): the row's own Worker's production widget secret, from production's state; staging uses the committed test pair (D-267), so the row is production's only.
const SOURCED = new Set(["owner-totp", "turnstile-secret", "repertoire-config", "backup-signing-key", "backup-outside-key"]);
// REP-0007: a Worker holding one of these gets a keyed fingerprint (its values may be low-entropy).
const KEYED = new Set(["repertoire-config"]);
/** The keyed fingerprint's key labels, by environment (REP-0007): staging's from its state passphrase; production's from POLYPHONY_CLAIMS_SEED (REP-0010), never the claims pair's label. */
export const SOURCE_KEY_LABELS = Object.freeze({ staging: "polyphony/staging/source-fp/v1", production: "polyphony/production/source-fp/v1" });
const PRODUCTION_ONLY = new Set(["turnstile-secret"]);
/** Whether a manifest row is made in env at all (turnstile-secret: production only). */
export const rowIn = (r, env) => !(PRODUCTION_ONLY.has(r.kind) && env !== "production");
/** The fingerprint's fixed label; a new version changes every fingerprint, so every sourced row is put once. */
export const SOURCE_LABEL = "polyphony/source-fp/v1";
const SRC = /^[A-Za-z0-9_-]{11}$/;

/**
 * A Worker's sourced values as one fingerprint: the first 64 bits, base64url,
 * of SHA-256 over the label, then each row's name and value in order. Every
 * value in it carries at least 128 bits (random, or derived from staging's
 * passphrase or production's claims seed), so 64 bits of its hash confirm
 * nothing. The exception is a Worker holding a repertoire-config row, whose
 * Library config may be guessable: it gets keyedSourceFingerprint instead.
 * null for none.
 */
export function sourceFingerprint(entries) {
  if (entries.length === 0) return null;
  const h = createHash("sha256").update(SOURCE_LABEL);
  for (const [name, value] of entries) h.update(`\0${name}\0${value}`);
  return h.digest().subarray(0, 8).toString("base64url");
}

/**
 * The keyed form (REP-0007), for a Worker holding a low-entropy sourced value
 * (a Library config): the first 64 bits, base64url, of HMAC-SHA-256 under
 * `key` over the same label and rows, so it has the same 11-character
 * `src:` form and confirms nothing without the key. null for none.
 */
export function keyedSourceFingerprint(key, entries) {
  if (entries.length === 0) return null;
  if (!Buffer.isBuffer(key) || key.length < 32) throw new Error("keyedSourceFingerprint: a 32-byte key is required");
  const h = createHmac("sha256", key).update(SOURCE_LABEL);
  for (const [name, value] of entries) h.update(`\0${name}\0${value}`);
  return h.digest().subarray(0, 8).toString("base64url");
}

/** The keyed fingerprint's key for env, or null with a problem (REP-0007): staging's is HKDF of its state passphrase; production's is HKDF of the claims seed's 32 bytes (REP-0010). */
export function sourceFingerprintKey(env, { passphrase, claimsSeed } = {}) {
  if (env === "production") {
    const bytes = parseClaimsSeed(claimsSeed);
    if (bytes === null) return { key: null, problem: `a keyed source fingerprint is derived from ${CLAIMS_SEED}, which is not set or isn't 32 bytes of unpadded base64url; run the bootstrap (D-388)` };
    return { key: Buffer.from(hkdfSync("sha256", bytes, Buffer.alloc(0), SOURCE_KEY_LABELS.production, 32)), problem: null };
  }
  if (env !== "staging") return { key: null, problem: `a keyed source fingerprint has no key for ${env}` };
  if (typeof passphrase !== "string" || passphrase === "") return { key: null, problem: "a keyed source fingerprint is derived from staging's state passphrase (TF_STATE_PASSPHRASE), which is not set" };
  return { key: derive(passphrase, SOURCE_KEY_LABELS.staging, 32), problem: null };
}

/**
 * The problems a run's Library configs have, before anything runs
 * (REP-0007): for each deployed Worker with a repertoire-config row, the
 * config's own refusals (member and rule only, from repertoire.mjs) or its
 * absence, and the keyed fingerprint's key. repertoireConfig: readRepertoireConfig's
 * result, or undefined when the job holds none. Never a value.
 */
export function repertoireConfigProblems({ manifest, env, deployed, repertoireConfig, passphrase, claimsSeed }) {
  const problems = [];
  for (const [c, rows] of Object.entries(manifest.workers)) {
    if (!deployed.includes(c)) continue;
    for (const r of rows) {
      if (r.kind !== "repertoire-config") continue;
      const at = `${c}.${r.name}`;
      if (repertoireConfig === undefined || repertoireConfig === null) problems.push(`${at}: repertoire-config needs the ${env} environment's POLYPHONY_REPERTOIRE_CONFIG secret (D-104, D-347; development/scripts/deploy/repertoire-config-set.sh sets it)`);
      else if (!repertoireConfig.ok) for (const reason of repertoireConfig.reasons ?? [repertoireConfig.reason]) problems.push(`${at}: ${reason}`);
      const k = sourceFingerprintKey(env, { passphrase, claimsSeed });
      if (k.problem) problems.push(`${at}: ${k.problem}`);
    }
  }
  return problems;
}

/** The `src:<fp>` a version message carries, or null. */
export function sourceFromMessage(message) {
  const m = / src:(\S+)$/.exec(String(message ?? ""));
  return m && SRC.test(m[1]) ? m[1] : null;
}
const COMPONENT = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const NAME = /^[A-Z][A-Z0-9_]*$/;
// A pair name and its 9-character suffix fit the kid Motifs accept (1-32 of [a-z0-9-]).
const PAIR = /^[a-z][a-z0-9-]{0,22}$/;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of text.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 TOTP (HMAC-SHA1), for the live checks' sign-in. */
export function totp(secretBase32, timeSeconds, { digits = 6, step = 30 } = {}) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeSeconds / step)));
  const h = createHmac("sha1", base32Decode(secretBase32)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits;
  return String(n).padStart(digits, "0");
}

const derive = (passphrase, label, len) => {
  if (typeof passphrase !== "string" || passphrase === "") throw new Error("deriving staging's secrets needs staging's state passphrase");
  return Buffer.from(hkdfSync("sha256", passphrase, Buffer.alloc(0), label, len));
};

/** A TOTP secret as the bootstrap writes it: unpadded upper-case base32 of at least 16 bytes (RFC 4226 R6). */
export function totpSecretFits(text) {
  return typeof text === "string" && /^[A-Z2-7]+$/.test(text) && base32Decode(text).length >= 16;
}

/** Staging's claims key pair as a private JWK: HKDF of the passphrase under LABELS.claims, as the Ed25519 seed (D-328). */
export function deriveStagingClaimsJwk(passphrase) {
  const seed = derive(passphrase, LABELS.claims, 32);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" }).export({ format: "jwk" });
}

/** A claims seed as the bootstrap writes it: 32 bytes of unpadded base64url, the Subject pepper's shape -> its bytes, or null (D-388). */
export const parseClaimsSeed = parsePepper;

/** The refusal for a missing or malformed claims seed: names the variable, never a value (D-388). */
export const CLAIMS_SEED_PROBLEM = `production's claims pair is derived from ${CLAIMS_SEED}, which is not set or isn't 32 bytes of unpadded base64url; run the bootstrap (D-388)`;

/** Production's claims key pair as a private JWK: HKDF of the seed's 32 bytes under PRODUCTION_LABELS.claims, as the Ed25519 seed (D-388). */
export function deriveProductionClaimsJwk(seedText) {
  const bytes = parseClaimsSeed(seedText);
  if (bytes === null) throw new Error(CLAIMS_SEED_PROBLEM);
  const seed = Buffer.from(hkdfSync("sha256", bytes, Buffer.alloc(0), PRODUCTION_LABELS.claims, 32));
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" }).export({ format: "jwk" });
}

export const randomTotpSecret = () => base32Encode(randomBytes(20));

/** A pair's key id: the pair name and 8 hex of SHA-256 over the public x (CAD-0002). */
export function pairKid(pair, x) {
  return `${pair}-${createHash("sha256").update(String(x)).digest("hex").slice(0, 8)}`;
}

/**
 * Whether a manifest row's secret exists in an environment: a production-only
 * kind (turnstile-secret: staging keeps the committed test pair, D-267) only
 * on production; every other kind on both (no kind is staging-only since
 * staging's derived TOTP secret ended, FER-0012). The parity report
 * (PLAT-0020) reads this.
 */
export function appliesIn(row, env) {
  return rowIn(row, env);
}

export function readManifest(doc) {
  if (doc === null || typeof doc !== "object" || typeof doc.workers !== "object" || doc.workers === null || Array.isArray(doc.workers)) {
    throw new Error("secrets manifest: expected { \"workers\": { <component>: [rows] } }");
  }
  const workers = {};
  for (const [component, rows] of Object.entries(doc.workers)) {
    if (!COMPONENT.test(component)) throw new Error(`secrets manifest: bad component name ${JSON.stringify(component)}`);
    if (!Array.isArray(rows)) throw new Error(`secrets manifest: ${component} must list rows`);
    workers[component] = rows.map((r) => {
      if (!NAME.test(String(r?.name))) throw new Error(`secrets manifest: ${component}: bad secret name ${JSON.stringify(r?.name)}`);
      if (!KINDS.includes(r.kind)) throw new Error(`secrets manifest: ${component}.${r.name}: unknown kind ${JSON.stringify(r.kind)}`);
      if (/SUBJECT_PEPPER/.test(r.name) && r.kind !== "subject-pepper") {
        throw new Error(`secrets manifest: ${component}.${r.name}: a Subject pepper comes only from the bootstrap (D-206); its kind must be subject-pepper, not ${r.kind}`);
      }
      if (r.name === "OWNER_TOTP_SECRET" && r.kind !== "owner-totp") {
        throw new Error(`secrets manifest: ${component}.${r.name}: the Owner's TOTP secret comes from the bootstrap (D-330, D-374); its kind must be owner-totp, not ${r.kind}`);
      }
      const isPair = r.kind.startsWith("ed25519-");
      if (isPair && !PAIR.test(String(r.pair))) throw new Error(`secrets manifest: ${component}.${r.name}: ${r.kind} needs a pair name`);
      return isPair ? { name: r.name, kind: r.kind, pair: r.pair } : { name: r.name, kind: r.kind };
    });
  }
  return { workers };
}

const defaultGen = {
  random: (len) => randomBytes(len),
  ed25519: () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    return privateKey.export({ format: "jwk" });
  },
};

/**
 * The manifest's rules for a run, shared by planGenerated and the dry run
 * (PLAT-0021): every problem, none of them a value. deployed: the components
 * this run deploys (required). absent: why a component isn't deployed
 * ("held", "staging-only"), for the message.
 *   - a pair needs exactly one ed25519-private row;
 *   - FU-743: a pair whose verifier this run deploys while its holder isn't
 *     deployed is refused, whatever the holder already holds. Secrets are
 *     listed only for deployed Workers, so the run can't see a held
 *     holder's private half and would make a new pair no one signs with.
 *     The derived claims pair (D-328 staging, D-388 production) is the same
 *     every run, so it is exempt.
 */
export function manifestProblems({ manifest, env, deployed, absent = {} }) {
  if (!Array.isArray(deployed)) throw new Error("manifestProblems: deployed (the components this run deploys) is required");
  const problems = [];
  const pairs = {};
  for (const [c, rows] of Object.entries(manifest.workers)) {
    for (const r of rows) {
      if (r.pair) {
        const p = (pairs[r.pair] ??= { priv: [], pub: [] });
        (r.kind === "ed25519-private" ? p.priv : p.pub).push({ c, name: r.name });
      }
    }
  }
  for (const [name, p] of Object.entries(pairs)) {
    if (p.priv.length !== 1) {
      problems.push(`pair ${name}: needs exactly one ed25519-private row, has ${p.priv.length}`);
      continue;
    }
    const holder = p.priv[0];
    const pubs = p.pub.filter((v) => deployed.includes(v.c));
    if (pubs.length === 0 || deployed.includes(holder.c) || name === DERIVED_PAIR) continue;
    const list = pubs.map((v) => `${v.c}.${v.name}`).join(", ");
    problems.push(`pair ${name}: ${list} ${pubs.length > 1 ? "are" : "is"} deployed to ${env}, but its holder ${holder.c}.${holder.name} is not deployed (${absent[holder.c] ?? "not in this run"}); a new pair would have no signer, so deploy the holder in the same run (FU-743)`);
  }
  return problems;
}

/**
 * existing: { component: [secret names present] }. deployed: the
 * components this run deploys; the claims pair (D-328, D-388) is written
 * to each of them that holds or verifies it, whenever the run changes any of
 * them; required, and a Worker it doesn't name gets nothing planned
 * (PLAT-0021). current: the deployed components whose live version already carries
 * this run's tag. When every holder and verifier among them is current and
 * already has its secret, the pair is not written again, so a run that
 * changes nothing deploys nothing; the pair can only differ after a
 * passphrase or seed rotation, and then all of them still hold the same old
 * one. claimsSeed: production's POLYPHONY_CLAIMS_SEED (D-388). Returns
 * { put: { component: { NAME: value } }, problems: [..], source, masks };
 * masks: the derived pair's private and public values, for the deploy's
 * mask before anything runs. Nothing is put when there is any problem.
 * restored: { component: { NAME: value } }, the keys opened from the copy of
 * a component that is being restored (OPS-0005): each is put whatever is
 * there, and none of them is ever made anew.
 */
export function planGenerated({ manifest, env, existing = {}, deployed, current = [], liveSource = {}, passphrase, claimsSeed, subjectPepper, ownerEmail, ownerTotpSecret, turnstileSecrets = {}, repertoireConfig, backupSigningRoot, backupOutsideKey, restored = {}, gen = {} }) {
  const g = { ...defaultGen, ...gen };
  const put = {};
  const problems = [...manifestProblems({ manifest, env, deployed }), ...repertoireConfigProblems({ manifest, env, deployed, repertoireConfig, passphrase, claimsSeed })];
  if (problems.length) return { put: {}, problems, source: {}, masks: [] };
  const sourced = {};
  const masks = [];
  const has = (c, n) => (existing[c] ?? []).includes(n);
  const add = (c, n, v) => ((put[c] ??= {})[n] = v);
  const source = (c, n, v) => (sourced[c] ??= []).push([n, v]);
  const pairs = {};
  const claims = [];
  const keyed = new Set();
  for (const [c, rows] of Object.entries(manifest.workers)) {
    for (const r of rows) {
      const at = `${c}.${r.name}`;
      if (PRODUCTION_ONLY.has(r.kind) && env !== "production") continue;
      if (r.pair) {
        const p = (pairs[r.pair] ??= { priv: [], pub: [] });
        (r.kind === "ed25519-private" ? p.priv : p.pub).push({ c, name: r.name });
        continue;
      }
      // PLAT-0021: a Worker this run doesn't deploy gets nothing planned (its rows wait for the run that deploys it).
      if (!deployed.includes(c)) continue;
      if (SOURCED.has(r.kind)) {
        if (KEYED.has(r.kind)) keyed.add(c);
        const v = sourcedValue(r, c, at, { env, ownerTotpSecret, turnstileSecrets, repertoireConfig, backupSigningRoot, backupOutsideKey }, problems);
        if (v !== null) source(c, r.name, v);
        // The composed Library config, whole, beside the job's per-term masks (REP-0007).
        if (v !== null && KEYED.has(r.kind)) masks.push(v);
        if (v !== null && r.kind === "backup-signing-key") masks.push(JSON.parse(v).d, v);
        continue;
      }
      const old = restored[c]?.[r.name];
      if (old !== undefined) {
        // Every SubjectId in the data comes from the pepper it was written with (D-206).
        if (r.kind === "subject-pepper" && old !== subjectPepper) problems.push(`${at}: the copy's isn't this environment's POLYPHONY_SUBJECT_PEPPER, so its data belongs to another one`);
        masks.push(old);
        add(c, r.name, old);
        continue;
      }
      if (has(c, r.name)) continue;
      if (r.kind === "random32") add(c, r.name, g.random(32).toString("base64url"));
      else if (r.kind === "fugue-cursor-keys") add(c, r.name, JSON.stringify({ current: { kid: FUGUE_CURSOR_KID, secret: g.random(32).toString("base64url") }, accepted: [] }));
      else if (r.kind === "subject-pepper") {
        if (!parsePepper(subjectPepper)) {
          problems.push(`${at}: subject-pepper needs the environment's POLYPHONY_SUBJECT_PEPPER, 32 bytes of unpadded base64url from the bootstrap (D-206)`);
          continue;
        }
        add(c, r.name, subjectPepper);
      }
      else if (r.kind === "owner-email") {
        if (typeof ownerEmail !== "string" || ownerEmail === "") {
          problems.push(`${at}: owner-email needs the deploy's POLYPHONY_OWNER_EMAIL (D-104)`);
          continue;
        }
        add(c, r.name, ownerEmail);
      }
    }
  }
  for (const [name, p] of Object.entries(pairs)) {
    // manifestProblems has checked each pair has one holder, and that a deployed verifier's holder is deployed (FU-743).
    const holder = p.priv[0];
    // FU-741: a verifier this run doesn't deploy (Echo off production, D-280; a held Worker) gets no half
    // now, and its absence is no problem; it would be the day it joins this environment's deploy.
    const pubs = p.pub.filter((v) => deployed.includes(v.c));
    if (name === DERIVED_PAIR) {
      // D-328, D-388, D-332: the same pair every run, from staging's passphrase or production's seed, so writing it again is always safe.
      const jwk = derivedClaimsJwk(env, { passphrase, claimsSeed }, problems);
      if (jwk === null) continue;
      // Sourced too: every user's fingerprint covers its half, and a stale one (after a
      // passphrase or seed rotation, all of them) writes the pair to every user this run deploys.
      const kid = pairKid(name, jwk.x);
      const values = [[holder, JSON.stringify({ kty: "OKP", crv: "Ed25519", kid, x: jwk.x, d: jwk.d })], ...p.pub.map((v) => [v, JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid, x: jwk.x }] })])];
      const users = values.filter(([u]) => deployed.includes(u.c));
      masks.push(jwk.d, ...users.map(([, v]) => v));
      for (const [u, v] of users) source(u.c, u.name, v);
      claims.push({ users, ok: (stale) => users.every(([u]) => current.includes(u.c) && has(u.c, u.name) && !stale(u.c)) });
      continue;
    }
    // A holder this run doesn't deploy: none of its verifiers are deployed either (manifestProblems), so nothing to write.
    if (!deployed.includes(holder.c)) continue;
    const old = restored[holder.c]?.[holder.name];
    if (old !== undefined) {
      const jwk = pairFrom(old);
      if (jwk === null) {
        problems.push(`pair ${name}: the copy's ${holder.c}.${holder.name} isn't a key pair`);
        continue;
      }
      masks.push(jwk.d, old);
      add(holder.c, holder.name, old);
      for (const v of pubs) add(v.c, v.name, JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: jwk.kid, x: jwk.x }] }));
    } else if (!has(holder.c, holder.name)) {
      const jwk = g.ed25519();
      const kid = pairKid(name, jwk.x);
      add(holder.c, holder.name, JSON.stringify({ kty: "OKP", crv: "Ed25519", kid, x: jwk.x, d: jwk.d }));
      for (const v of pubs) add(v.c, v.name, JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid, x: jwk.x }] }));
    } else {
      const missing = pubs.filter((v) => !has(v.c, v.name)).map((v) => `${v.c}.${v.name}`);
      if (missing.length) problems.push(`pair ${name}: ${missing.join(", ")} lacks its public key, but the private key exists and can't be read back; rotate the pair (FU-270)`);
    }
  }
  // A Worker's sourced rows go again, all of them, when its live fingerprint is missing or differs.
  const fps = {};
  // REP-0007: a Worker holding a low-entropy sourced value gets the keyed form; every other keeps the plain one.
  const fpKey = keyed.size ? sourceFingerprintKey(env, { passphrase, claimsSeed }).key : null;
  for (const [c, entries] of Object.entries(sourced)) fps[c] = keyed.has(c) ? (fpKey === null ? null : keyedSourceFingerprint(fpKey, entries)) : sourceFingerprint(entries);
  const stale = (c) => Object.hasOwn(fps, c) && liveSource[c] !== fps[c];
  const pairRows = new Set(claims.flatMap((k) => k.users.map(([u]) => `${u.c}.${u.name}`)));
  for (const [c, entries] of Object.entries(sourced)) {
    for (const [n, v] of entries) if (!pairRows.has(`${c}.${n}`) && (stale(c) || !has(c, n))) add(c, n, v);
  }
  // The claims pair goes to every user this run deploys at once (D-332), when any is new, changed or stale.
  for (const k of claims) if (!k.ok(stale)) for (const [u, v] of k.users) add(u.c, u.name, v);
  return problems.length ? { put: {}, problems, source: {}, masks: [] } : { put, problems, source: fps, masks };
}

/** A stored private JWK as { kid, x, d }, its public half worked out from its private one; null when it isn't one. Node refuses one whose two halves don't belong together. */
function pairFrom(text) {
  try {
    const { kty, crv, kid, x, d } = JSON.parse(text);
    const own = createPublicKey(createPrivateKey({ key: { kty, crv, x, d }, format: "jwk" })).export({ format: "jwk" });
    return typeof kid === "string" && kid !== "" && own.crv === "Ed25519" ? { kid, x: own.x, d } : null;
  } catch {
    return null;
  }
}

// The environment's derived claims pair as a private JWK, or null with a problem naming the variable (D-328, D-388).
function derivedClaimsJwk(env, { passphrase, claimsSeed }, problems) {
  if (env === "production") {
    if (parseClaimsSeed(claimsSeed) === null) {
      problems.push(`pair ${DERIVED_PAIR}: ${CLAIMS_SEED_PROBLEM}`);
      return null;
    }
    return deriveProductionClaimsJwk(claimsSeed);
  }
  if (typeof passphrase !== "string" || passphrase === "") {
    problems.push(`pair ${DERIVED_PAIR}: staging's ${DERIVED_PAIR} pair is derived from staging's state passphrase (TF_STATE_PASSPHRASE), which is not set (D-328)`);
    return null;
  }
  return deriveStagingClaimsJwk(passphrase);
}

// A sourced row's value, or null with a problem.
function sourcedValue(r, c, at, { env, ownerTotpSecret, turnstileSecrets, repertoireConfig, backupSigningRoot, backupOutsideKey }, problems) {
  // repertoireConfigProblems has already named any gap.
  if (r.kind === "repertoire-config") return repertoireConfig?.ok === true && typeof repertoireConfig.value === "string" ? repertoireConfig.value : null;
  if (r.kind === "turnstile-secret") {
    // The Worker's own widget's secret (D-46): never another Worker's.
    const secret = Object.hasOwn(turnstileSecrets ?? {}, c) ? turnstileSecrets[c] : undefined;
    const problem = turnstileKeyProblem(secret, `production's ${c} Turnstile secret (the ${c}_turnstile_secret output)`);
    if (problem === null) return secret;
    problems.push(`${at}: ${problem}`);
    return null;
  }
  if (r.kind === "backup-signing-key") {
    if (isSigningRoot(backupSigningRoot)) return JSON.stringify(componentSigningJwk(env, backupSigningRoot, c));
    problems.push(`${at}: ${SIGNING_ROOT_PROBLEM}`);
    return null;
  }
  if (r.kind === "backup-outside-key") {
    if (isOutsideKey(backupOutsideKey)) return backupOutsideKey;
    problems.push(`${at}: backup-outside-key needs the ${env} environment's ${ADD_KEY}; run development/scripts/backup/outside-store.sh (D-399)`);
    return null;
  }
  if (r.kind === "owner-totp") {
    if (totpSecretFits(ownerTotpSecret)) return ownerTotpSecret;
    problems.push(`${at}: owner-totp needs the deploy's POLYPHONY_OWNER_TOTP_SECRET, base32 of at least 128 bits from the bootstrap (D-330, D-374)`);
    return null;
  }
  throw new Error(`${at}: ${r.kind} is not a sourced kind`);
}
