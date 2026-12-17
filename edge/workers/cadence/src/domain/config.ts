// Cadence's configuration (CAD-0002; D-104, FU-331). Pure. Every value is
// deploy config or a generated secret, never committed: the environment,
// Cadence's issuer (its MCP URL in this environment), the claims key set
// every Motif also holds, Cadence's signing key, on staging the Access
// team and application, and its MCP server name (D-367). Problems are named, never valued. Counterpoint
// still judges the keys themselves when the shell builds them.

export type Environment = "local" | "staging" | "production";

export type KeyEntry = { readonly kid: string; readonly publicKey: Uint8Array };

/** Cadence's private signing key: exactly kty OKP, crv Ed25519, kid, x and d. */
export type SigningJwk = { readonly kty: "OKP"; readonly crv: "Ed25519"; readonly kid: string; readonly x: string; readonly d: string };

export type AccessFacts = { readonly teamDomain: string; readonly aud: string };

export type CadenceConfig = {
  readonly environment: Environment;
  readonly issuer: string;
  /** This environment's Fermata issuer, the metadata's one authorization server (CAD-0003). */
  readonly authorizationServer: string;
  readonly keys: readonly KeyEntry[];
  readonly signingKey: SigningJwk;
  /** Set on staging only, where Access is in front. */
  readonly access: AccessFacts | null;
  /** The MCP serverInfo.name (D-367): deploy config in staging and production, polyphony-local locally. */
  readonly serverName: string;
};

export type ConfigProblem =
  | "unknown-environment"
  | "missing-issuer"
  | "bad-issuer"
  | "missing-authorization-server"
  | "bad-authorization-server"
  | "missing-keys"
  | "malformed-keys"
  | "empty-key-set"
  | "private-key-member"
  | "unexpected-member"
  | "not-ed25519"
  | "bad-kid"
  | "duplicate-kid"
  | "bad-public-key"
  | "missing-signing-key"
  | "malformed-signing-key"
  | "missing-access-team"
  | "missing-access-aud"
  | "missing-server-name"
  | "bad-server-name";

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: ConfigProblem };

const KID_RE = /^[a-z0-9-]{1,32}$/;
const KEY_MEMBERS = new Set(["kty", "crv", "kid", "x"]);
const SIGNING_MEMBERS = ["crv", "d", "kid", "kty", "x"];
const TEAM_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const AUD_RE = /^[A-Za-z0-9._-]{1,128}$/;
/** The name the deploy's check allows (development/scripts/environments/lib/rules.mjs, mcpServerNameProblem). */
const SERVER_NAME_RE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;
/** Local has no deploy config; its name says so. */
export const LOCAL_SERVER_NAME = "polyphony-local";
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * An https:// URL written canonically (lower-case host, no userinfo, port,
 * query, fragment or trailing slash), the same rule Fermata's config applies
 * to its issuer and resource, so the two Workers can't disagree on a URL.
 */
function canonicalHttps(text: string): URL | undefined {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "" || u.search !== "" || u.hash !== "") return undefined;
  return u.href === text ? u : undefined;
}

/** A value that is a real setting: a non-empty string, not a placeholder left unfilled. */
function setting(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 && !v.includes("{{") ? v : undefined;
}

export function parseEnvironment(v: unknown): Parsed<Environment> {
  return v === "local" || v === "staging" || v === "production" ? { ok: true, value: v } : { ok: false, problem: "unknown-environment" };
}

/** 32 bytes from canonical unpadded base64url (43 characters, unused bits zero), or undefined. */
export function key32(x: string): Uint8Array | undefined {
  if (x.length !== 43) return undefined;
  const out = new Uint8Array(33);
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (const ch of x) {
    const v = B64URL.indexOf(ch);
    if (v < 0) return undefined;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  if (n !== 32 || acc !== 0) return undefined;
  return out.slice(0, 32);
}

function json(text: string): unknown {
  try {
    return text.isWellFormed() ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The claims key set: a JWK Set of Ed25519 public keys, each with a kid
 * (the shape every Motif reads, FU-331). Refused whole when anything is off.
 */
export function parseKeySet(text: unknown): Parsed<KeyEntry[]> {
  const t = setting(text);
  if (t === undefined) return { ok: false, problem: "missing-keys" };
  const set = json(t);
  if (set === null || typeof set !== "object" || Array.isArray(set)) return { ok: false, problem: "malformed-keys" };
  const members = Object.keys(set);
  if (members.length !== 1 || members[0] !== "keys") return { ok: false, problem: "malformed-keys" };
  const keys = (set as { keys: unknown }).keys;
  if (!Array.isArray(keys)) return { ok: false, problem: "malformed-keys" };
  if (keys.length === 0) return { ok: false, problem: "empty-key-set" };
  for (const k of keys) {
    if (k !== null && typeof k === "object" && Object.hasOwn(k, "d")) return { ok: false, problem: "private-key-member" };
  }
  const out: KeyEntry[] = [];
  const seen = new Set<string>();
  for (const k of keys as unknown[]) {
    if (k === null || typeof k !== "object" || Array.isArray(k)) return { ok: false, problem: "malformed-keys" };
    if (Object.keys(k).some((m) => !KEY_MEMBERS.has(m))) return { ok: false, problem: "unexpected-member" };
    const { kty, crv, kid, x } = k as Record<string, unknown>;
    if (kty !== "OKP" || crv !== "Ed25519") return { ok: false, problem: "not-ed25519" };
    if (typeof kid !== "string" || !KID_RE.test(kid)) return { ok: false, problem: "bad-kid" };
    if (seen.has(kid)) return { ok: false, problem: "duplicate-kid" };
    seen.add(kid);
    const publicKey = typeof x === "string" ? key32(x) : undefined;
    if (publicKey === undefined) return { ok: false, problem: "bad-public-key" };
    out.push({ kid, publicKey });
  }
  return { ok: true, value: out };
}

/** Cadence's signing key: a private Ed25519 JWK with exactly kty, crv, kid, x and d. */
export function parseSigningKey(text: unknown): Parsed<SigningJwk> {
  const t = setting(text);
  if (t === undefined) return { ok: false, problem: "missing-signing-key" };
  const k = json(t);
  if (k === null || typeof k !== "object" || Array.isArray(k)) return { ok: false, problem: "malformed-signing-key" };
  const members = Object.keys(k).sort();
  const { kty, crv, kid, x, d } = k as Record<string, unknown>;
  const shaped =
    members.length === SIGNING_MEMBERS.length &&
    members.every((m, i) => m === SIGNING_MEMBERS[i]) &&
    kty === "OKP" &&
    crv === "Ed25519" &&
    typeof kid === "string" &&
    KID_RE.test(kid) &&
    typeof x === "string" &&
    key32(x) !== undefined &&
    typeof d === "string" &&
    key32(d) !== undefined;
  if (!shaped) return { ok: false, problem: "malformed-signing-key" };
  return { ok: true, value: { kty: "OKP", crv: "Ed25519", kid: kid as string, x: x as string, d: d as string } };
}

/** The Access team (its issuer, `https://<team>.cloudflareaccess.com`) and the application's audience tag. */
export function parseAccess(team: unknown, aud: unknown): Parsed<AccessFacts> {
  const t = setting(team);
  if (t === undefined || !TEAM_RE.test(t)) return { ok: false, problem: "missing-access-team" };
  const a = setting(aud);
  if (a === undefined || !AUD_RE.test(a)) return { ok: false, problem: "missing-access-aud" };
  return { ok: true, value: { teamDomain: t, aud: a } };
}

/** What Cadence reads from its environment. */
export type ConfigVars = {
  readonly POLYPHONY_ENVIRONMENT?: unknown;
  readonly CADENCE_ISSUER?: unknown;
  readonly CADENCE_AUTHORIZATION_SERVER?: unknown;
  readonly CADENCE_VERIFYING_KEYS?: unknown;
  readonly CADENCE_SIGNING_KEY?: unknown;
  readonly ACCESS_TEAM_DOMAIN?: unknown;
  readonly ACCESS_AUD?: unknown;
  readonly CADENCE_SERVER_NAME?: unknown;
};

/** Cadence's whole configuration, or the first problem with it. Staging needs the Access facts. */
export function parseConfig(vars: ConfigVars): Parsed<CadenceConfig> {
  const environment = parseEnvironment(vars.POLYPHONY_ENVIRONMENT);
  if (!environment.ok) return environment;
  const issuer = setting(vars.CADENCE_ISSUER);
  if (issuer === undefined) return { ok: false, problem: "missing-issuer" };
  const issuerUrl = canonicalHttps(issuer);
  if (issuerUrl === undefined || issuerUrl.pathname !== "/mcp") return { ok: false, problem: "bad-issuer" };
  const authorizationServer = setting(vars.CADENCE_AUTHORIZATION_SERVER);
  if (authorizationServer === undefined) return { ok: false, problem: "missing-authorization-server" };
  const asUrl = canonicalHttps(authorizationServer);
  if (asUrl === undefined || asUrl.origin !== issuerUrl.origin || asUrl.pathname !== "/oauth") return { ok: false, problem: "bad-authorization-server" };
  const keys = parseKeySet(vars.CADENCE_VERIFYING_KEYS);
  if (!keys.ok) return keys;
  const signingKey = parseSigningKey(vars.CADENCE_SIGNING_KEY);
  if (!signingKey.ok) return signingKey;
  let access: AccessFacts | null = null;
  if (environment.value === "staging") {
    const a = parseAccess(vars.ACCESS_TEAM_DOMAIN, vars.ACCESS_AUD);
    if (!a.ok) return a;
    access = a.value;
  }
  const name = setting(vars.CADENCE_SERVER_NAME);
  if (name === undefined && environment.value !== "local") return { ok: false, problem: "missing-server-name" };
  const serverName = name ?? LOCAL_SERVER_NAME;
  if (!SERVER_NAME_RE.test(serverName)) return { ok: false, problem: "bad-server-name" };
  return { ok: true, value: { environment: environment.value, issuer, authorizationServer, keys: keys.value, signingKey: signingKey.value, access, serverName } };
}
