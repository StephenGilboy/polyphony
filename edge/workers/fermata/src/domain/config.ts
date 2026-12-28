// Fermata's configuration (FER-0001). Pure: reads the bindings into a typed
// config, or the list of settings that are wrong, by name only, never by
// value (D-104). Every rule is Counterpoint's: the Owner SubjectId is parsed
// as an OwnerSubject (chat, empty or malformed refused, never "no Owner"),
// the lifetimes are checked against D-240's bounds. The pepper's spelling
// and the Owner check need Web Crypto, so the shell does them
// (src/shell/startup.ts). Nothing has a default. FER-0004 adds the OAuth
// issuer and the one resource, both from the deploy (D-104, D-255).
// FER-0014 adds staging's Access team and application, read by the one rule
// Cadence uses too. FER-0013 adds the switch for the Owner's own pages: only
// `on` turns them on, and anything else, or nothing, is off, so a wrong word
// closes them and stops nothing else.
import { type AccessFacts, type Lifetimes, liveScopes, parseLifetimes, parseOwnerSubject, readAccessFacts } from "@polyphony/counterpoint";
import { isTestKey } from "./sign_in/turnstile.ts";

/** The environments Fermata serves: exactly these. */
export type Served = "local" | "staging" | "production";

export type FermataConfig = {
  readonly environment: Served;
  /** The Subject pepper's text, imported by the shell; never logged. */
  readonly pepper: string;
  /** The Owner's email (a secret, D-06); never logged. */
  readonly ownerEmail: string;
  /** The Owner's SubjectId, as Counterpoint parsed it. */
  readonly ownerSubjectId: string;
  readonly lifetimes: Lifetimes;
  /** The OAuth issuer, `https://<host>/oauth`, from the deploy (FER-0004, D-255). */
  readonly issuer: string;
  /** The one resource and token audience: this environment's MCP URL, from the deploy. */
  readonly resource: string;
  /** The Motifs live in this environment, as Motif ids (D-379): only their Scopes are offered, granted and accepted. */
  readonly liveMotifs: readonly string[];
  /** The Access team and application in front of staging (FER-0014, D-46); null elsewhere, where there is no Access. */
  readonly access: AccessFacts | null;
  /** Whether the Owner's own pages are open here (`OWNER_PAGES`, FER-0013, D-426): while not, no Owner session starts or works. */
  readonly ownerPages: boolean;
};

/** A live component that is a Motif is named `motif-<id>` (the Worker's folder name, D-379). */
const MOTIF_PREFIX = "motif-";

/**
 * The live Motifs from the deploy's live-components list (`{{live-components}}`,
 * OVT-0009, D-379): a JSON array of component names, none repeated; each
 * `motif-<id>` entry is Motif `<id>`, which Counterpoint must accept as a
 * Motif id. Anything else is a problem, never an empty list.
 */
export function readLiveMotifs(raw: unknown): readonly string[] | undefined {
  if (!present(raw)) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(v) || !v.every((c) => typeof c === "string" && c !== "") || new Set(v).size !== v.length) return undefined;
  const motifs = (v as string[]).filter((c) => c.startsWith(MOTIF_PREFIX)).map((c) => c.slice(MOTIF_PREFIX.length));
  // Counterpoint refuses a malformed Motif id; nothing is skipped.
  return liveScopes("", motifs).ok ? Object.freeze(motifs) : undefined;
}

const HTTPS_URL = /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:\/[^?#\s]*)?$/;

/** An https URL written in its one form: lower-case host, no userinfo, port, query or fragment. */
function httpsUrl(v: unknown): URL | undefined {
  if (typeof v !== "string" || !HTTPS_URL.test(v)) return undefined;
  try {
    const u = new URL(v);
    return u.href === v || u.href === `${v}/` ? u : undefined;
  } catch {
    return undefined;
  }
}

export type ConfigRead = { readonly ok: true; readonly value: FermataConfig } | { readonly ok: false; readonly problems: readonly string[] };

function present(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** Reads Fermata's bindings. A problem names the setting (and, for the lifetimes, Counterpoint's setting and reason), never its value. */
export function readConfig(env: Readonly<Record<string, unknown>>): ConfigRead {
  const problems: string[] = [];
  const environment = env["POLYPHONY_ENVIRONMENT"];
  const served = environment === "local" || environment === "staging" || environment === "production";
  if (!served) problems.push("POLYPHONY_ENVIRONMENT");

  const pepper = env["SUBJECT_PEPPER"];
  if (!present(pepper)) problems.push("SUBJECT_PEPPER");

  const ownerEmail = env["OWNER_EMAIL"];
  if (!present(ownerEmail)) problems.push("OWNER_EMAIL");

  const ownerRaw = env["OWNER_SUBJECT_ID"];
  const owner = typeof ownerRaw === "string" ? parseOwnerSubject(ownerRaw) : undefined;
  if (owner === undefined || !owner.ok) problems.push("OWNER_SUBJECT_ID");

  const lifetimesRaw = env["FERMATA_LIFETIMES"];
  const lifetimes = present(lifetimesRaw) ? parseLifetimes(lifetimesRaw) : undefined;
  if (lifetimes === undefined) problems.push("FERMATA_LIFETIMES");
  else if (!lifetimes.ok) {
    const e = lifetimes.error;
    problems.push(e.type === "InvalidLifetime" ? `FERMATA_LIFETIMES.${e.detail.setting}:${e.detail.reason}` : "FERMATA_LIFETIMES");
  }

  const resourceUrl = httpsUrl(env["FERMATA_RESOURCE"]);
  if (resourceUrl === undefined || resourceUrl.pathname === "/") problems.push("FERMATA_RESOURCE");
  const issuerUrl = httpsUrl(env["FERMATA_ISSUER"]);
  if (issuerUrl === undefined || issuerUrl.pathname !== "/oauth" || (resourceUrl !== undefined && issuerUrl.origin !== resourceUrl.origin)) problems.push("FERMATA_ISSUER");

  const liveMotifs = readLiveMotifs(env["LIVE_COMPONENTS"]);
  if (liveMotifs === undefined) problems.push("LIVE_COMPONENTS");

  // Only staging has Access in front, so elsewhere the two settings are ignored, whatever they hold.
  const facts = environment === "staging" ? readAccessFacts(env["ACCESS_TEAM_DOMAIN"], env["ACCESS_AUD"]) : null;
  if (facts !== null && !facts.ok) problems.push(facts.problem === "missing-access-team" ? "ACCESS_TEAM_DOMAIN" : "ACCESS_AUD");

  // D-267: Cloudflare's public test keys pass anyone's Turnstile, so a production Fermata holding one doesn't start.
  if (environment === "production") for (const k of ["TURNSTILE_SITEKEY", "TURNSTILE_SECRET"]) if (typeof env[k] === "string" && isTestKey(env[k])) problems.push(k);

  if (problems.length > 0 || !served || !present(pepper) || !present(ownerEmail) || owner === undefined || !owner.ok || lifetimes === undefined || !lifetimes.ok || issuerUrl === undefined || resourceUrl === undefined || liveMotifs === undefined || facts?.ok === false) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    value: { environment, pepper, ownerEmail, ownerSubjectId: owner.value, lifetimes: lifetimes.value, issuer: issuerUrl.href, resource: resourceUrl.href, liveMotifs, access: facts === null ? null : facts.value, ownerPages: env["OWNER_PAGES"] === "on" },
  };
}
