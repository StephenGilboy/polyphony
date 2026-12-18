// Generated Worker secrets (INFRA-0004; D-47, D-37, D-142, D-170). Pure apart
// from randomness, which the caller can pass in. The manifest
// (development/scripts/deploy/secrets.json) lists, per Worker, the secrets the
// deploy makes; a secret already present is never put again (Worker secrets
// are write-only, so presence is all we can see).
//   random32              32 random bytes, base64url (a pepper)
//   ed25519-private       one key pair per `pair`: the private JWK, with its
//                         kid, to its holder ({kty,crv,kid,x,d})
//   ed25519-public        the same pair's public key to each verifier, as a
//                         JWK Set with the same kid ({"keys":[{kty,crv,kid,x}]})
//                         (CAD-0002, FU-331: the shapes Cadence and Motifs read)
//   derived-totp          staging only: HKDF of staging's state passphrase (D-170)
//   subject-pepper        the environment's Subject pepper, made by the
//                         bootstrap (D-206), from POLYPHONY_SUBJECT_PEPPER;
//                         the only kind a Subject pepper row may have, so no
//                         Worker ever makes one of its own (INFRA-0006)
//   owner-totp            the Owner's TOTP secret (FER-0007, D-330): on
//                         staging the derived one above (the live checks
//                         compute codes from it), on production the
//                         bootstrap's random POLYPHONY_OWNER_TOTP_SECRET,
//                         base32 of at least 128 bits; the only kind an
//                         OWNER_TOTP_SECRET row may have
//   owner-email           the Owner's email, from the deploy's
//                         POLYPHONY_OWNER_EMAIL (FER-0004), already checked
//                         against the pepper and the Owner SubjectId by
//                         config.mjs's checkJob (D-206)
// Production's TOTP secret is random, from the bootstrap. Backup codes are
// made only by Fermata, on the Owner's Grants page (FER-0008, D-355).
// Staging's claims pair (D-328, TON-0005) is the one pair not generated once:
// it is derived from staging's state passphrase and written to the holder and
// each verifier the run deploys whenever the run changes any of them (D-332),
// so rotating the passphrase rotates it on the next deploy that changes one,
// and a run that stopped halfway (its Worker left untagged) is put right by
// the next run of the same commit.
// Sourced rows (FER-0007 PR 6a, FU-703, FU-605) are those whose value comes
// from outside the deploy and can change under a Worker that holds it:
// owner-totp, derived-*, and staging's claims pair. Each Worker's tagged
// version message carries `src:<fp>`, a fingerprint of its sourced values
// (sourceFingerprint); when the live one is missing or differs, the Worker's
// sourced rows are put again. owner-email is not sourced: it is low-entropy,
// and a fingerprint of it would confirm a guess.
import { createHash, createHmac, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { parsePepper } from "./subject.mjs";
import { turnstileKeyProblem } from "../../environments/lib/rules.mjs";

export const LABELS = { totp: "polyphony/staging/totp/v1", claims: "polyphony/staging/claims/v1" };
/** The pair staging derives from its state passphrase (D-328); every other pair, and production's, is generated once. */
export const DERIVED_STAGING_PAIR = "claims";
export const KINDS = ["random32", "ed25519-private", "ed25519-public", "derived-totp", "subject-pepper", "owner-email", "owner-totp", "turnstile-secret"];
const STAGING_ONLY = new Set(["derived-totp"]);
// turnstile-secret (CAD-0005, FU-497): production's widget secret from production's state; staging uses the committed test pair (D-267), so the row is production's only.
const SOURCED = new Set(["owner-totp", "derived-totp", "turnstile-secret"]);
const PRODUCTION_ONLY = new Set(["turnstile-secret"]);
/** Whether a manifest row is made in env at all (turnstile-secret: production only). */
export const rowIn = (r, env) => !(PRODUCTION_ONLY.has(r.kind) && env !== "production");
/** The fingerprint's fixed label; a new version changes every fingerprint, so every sourced row is put once. */
export const SOURCE_LABEL = "polyphony/source-fp/v1";
const SRC = /^[A-Za-z0-9_-]{11}$/;

/**
 * A Worker's sourced values as one fingerprint: the first 64 bits, base64url,
 * of SHA-256 over the label, then each row's name and value in order. Every
 * value in it carries at least 128 bits (random or derived from staging's
 * passphrase), so 64 bits of its hash confirm nothing. null for none.
 */
export function sourceFingerprint(entries) {
  if (entries.length === 0) return null;
  const h = createHash("sha256").update(SOURCE_LABEL);
  for (const [name, value] of entries) h.update(`\0${name}\0${value}`);
  return h.digest().subarray(0, 8).toString("base64url");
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

export function deriveStagingTotpSecret(passphrase) {
  return base32Encode(derive(passphrase, LABELS.totp, 20));
}

/** Staging's claims key pair as a private JWK: HKDF of the passphrase under LABELS.claims, as the Ed25519 seed (D-328). */
export function deriveStagingClaimsJwk(passphrase) {
  const seed = derive(passphrase, LABELS.claims, 32);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" }).export({ format: "jwk" });
}

export const randomTotpSecret = () => base32Encode(randomBytes(20));

/** A pair's key id: the pair name and 8 hex of SHA-256 over the public x (CAD-0002). */
export function pairKid(pair, x) {
  return `${pair}-${createHash("sha256").update(String(x)).digest("hex").slice(0, 8)}`;
}

/**
 * Whether a manifest row's secret exists in an environment: a staging-only
 * kind (derived-totp) only on staging, a production-only kind
 * (turnstile-secret: staging keeps the committed test pair, D-267) only on
 * production. planGenerated skips by rowIn and manifestProblems refuses a
 * staging-only kind off staging; the parity report (PLAT-0020) reads both
 * through this.
 */
export function appliesIn(row, env) {
  return rowIn(row, env) && !(STAGING_ONLY.has(row.kind) && env !== "staging");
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
        throw new Error(`secrets manifest: ${component}.${r.name}: the Owner's TOTP secret is staging's derived one or production's from the bootstrap (D-330); its kind must be owner-totp, not ${r.kind}`);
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
 *   - a staging-only kind (derived-*) on production is refused (D-170);
 *   - a pair needs exactly one ed25519-private row;
 *   - FU-743: a pair whose verifier this run deploys while its holder isn't
 *     deployed is refused, whatever the holder already holds. Secrets are
 *     listed only for deployed Workers, so the run can't see a held
 *     holder's private half and would make a new pair no one signs with.
 *     Staging's derived claims pair (D-328) is the same every run, so it is
 *     exempt.
 */
export function manifestProblems({ manifest, env, deployed, absent = {} }) {
  if (!Array.isArray(deployed)) throw new Error("manifestProblems: deployed (the components this run deploys) is required");
  const problems = [];
  const pairs = {};
  for (const [c, rows] of Object.entries(manifest.workers)) {
    for (const r of rows) {
      if (STAGING_ONLY.has(r.kind) && env !== "staging") problems.push(`${c}.${r.name}: ${r.kind} is staging only (D-170); production's comes from the bootstrap`);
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
    if (pubs.length === 0 || deployed.includes(holder.c) || (env === "staging" && name === DERIVED_STAGING_PAIR)) continue;
    const list = pubs.map((v) => `${v.c}.${v.name}`).join(", ");
    problems.push(`pair ${name}: ${list} ${pubs.length > 1 ? "are" : "is"} deployed to ${env}, but its holder ${holder.c}.${holder.name} is not deployed (${absent[holder.c] ?? "not in this run"}); a new pair would have no signer, so deploy the holder in the same run (FU-743)`);
  }
  return problems;
}

/**
 * existing: { component: [secret names present] }. deployed: the
 * components this run deploys; on staging the claims pair (D-328) is written
 * to each of them that holds or verifies it, whenever the run changes any of
 * them; required, and a Worker it doesn't name gets nothing planned
 * (PLAT-0021). current: the deployed components whose live version already carries
 * this run's tag. When every holder and verifier among them is current and
 * already has its secret, the pair is not written again, so a run that
 * changes nothing deploys nothing; the pair can only differ after a
 * passphrase rotation, and then all of them still hold the same old one. Returns
 * { put: { component: { NAME: value } }, problems: [..] }; nothing is put
 * when there is any problem.
 */
export function planGenerated({ manifest, env, existing = {}, deployed, current = [], liveSource = {}, passphrase, subjectPepper, ownerEmail, ownerTotpSecret, turnstileSecret, gen = {} }) {
  const g = { ...defaultGen, ...gen };
  const put = {};
  const problems = manifestProblems({ manifest, env, deployed });
  if (problems.length) return { put: {}, problems, source: {} };
  const sourced = {};
  const has = (c, n) => (existing[c] ?? []).includes(n);
  const add = (c, n, v) => ((put[c] ??= {})[n] = v);
  const source = (c, n, v) => (sourced[c] ??= []).push([n, v]);
  const pairs = {};
  const claims = [];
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
        const v = sourcedValue(r, at, env, { passphrase, ownerTotpSecret, turnstileSecret }, problems);
        if (v !== null) source(c, r.name, v);
        continue;
      }
      if (has(c, r.name)) continue;
      if (r.kind === "random32") add(c, r.name, g.random(32).toString("base64url"));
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
    if (env === "staging" && name === DERIVED_STAGING_PAIR) {
      // D-328, D-332: the same pair every run, from staging's passphrase, so writing it again is always safe.
      if (typeof passphrase !== "string" || passphrase === "") {
        problems.push(`pair ${name}: staging's ${name} pair is derived from staging's state passphrase (TF_STATE_PASSPHRASE), which is not set (D-328)`);
        continue;
      }
      // Sourced too: every user's fingerprint covers its half, and a stale one (after a
      // passphrase rotation, all of them) writes the pair to every user this run deploys.
      const jwk = deriveStagingClaimsJwk(passphrase);
      const kid = pairKid(name, jwk.x);
      const values = [[holder, JSON.stringify({ kty: "OKP", crv: "Ed25519", kid, x: jwk.x, d: jwk.d })], ...p.pub.map((v) => [v, JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid, x: jwk.x }] })])];
      const users = values.filter(([u]) => deployed.includes(u.c));
      for (const [u, v] of users) source(u.c, u.name, v);
      claims.push({ users, ok: (stale) => users.every(([u]) => current.includes(u.c) && has(u.c, u.name) && !stale(u.c)) });
      continue;
    }
    // A holder this run doesn't deploy: none of its verifiers are deployed either (manifestProblems), so nothing to write.
    if (!deployed.includes(holder.c)) continue;
    if (!has(holder.c, holder.name)) {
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
  for (const [c, entries] of Object.entries(sourced)) fps[c] = sourceFingerprint(entries);
  const stale = (c) => Object.hasOwn(fps, c) && liveSource[c] !== fps[c];
  const pairRows = new Set(claims.flatMap((k) => k.users.map(([u]) => `${u.c}.${u.name}`)));
  for (const [c, entries] of Object.entries(sourced)) {
    for (const [n, v] of entries) if (!pairRows.has(`${c}.${n}`) && (stale(c) || !has(c, n))) add(c, n, v);
  }
  // The claims pair goes to every user this run deploys at once (D-332), when any is new, changed or stale.
  for (const k of claims) if (!k.ok(stale)) for (const [u, v] of k.users) add(u.c, u.name, v);
  return problems.length ? { put: {}, problems, source: {} } : { put, problems, source: fps };
}

// A sourced row's value, or null with a problem.
function sourcedValue(r, at, env, { passphrase, ownerTotpSecret, turnstileSecret }, problems) {
  const pass = typeof passphrase === "string" && passphrase !== "";
  if (r.kind === "turnstile-secret") {
    const problem = turnstileKeyProblem(turnstileSecret, "production's Turnstile secret (the fermata_turnstile_secret output)");
    if (problem === null) return turnstileSecret;
    problems.push(`${at}: ${problem}`);
    return null;
  }
  if (r.kind === "owner-totp" && env !== "staging") {
    if (totpSecretFits(ownerTotpSecret)) return ownerTotpSecret;
    problems.push(`${at}: owner-totp needs the deploy's POLYPHONY_OWNER_TOTP_SECRET, base32 of at least 128 bits from the bootstrap (D-330)`);
    return null;
  }
  if (!pass) {
    problems.push(`${at}: ${r.kind} needs staging's state passphrase (TF_STATE_PASSPHRASE)`);
    return null;
  }
  return deriveStagingTotpSecret(passphrase);
}
