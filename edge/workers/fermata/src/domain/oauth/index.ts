// Fermata as the OAuth authorization server (FER-0004, D-255): the pure
// rules. Every Scope and lifetime decision is Counterpoint's; this module
// hands it the right things, shapes the library's options, the Grant's
// props and the TokenAuthority's answer, and says when an end entry may be
// written. No IO: the shell (src/shell/oauth/) does the library, KV and D1.
import {
  type Lifetimes,
  type SubjectKind,
  accessTokenLifetime,
  checkHeldScopes,
  checkLiveScopes,
  grantExpiresAt,
  grantScopes,
  isOwner,
  isOwnerAgents,
  liveScopes,
  ownerAgentScopes,
  publicScopes,
  splitScopeRequest,
} from "@polyphony/counterpoint";
import { type EndEvent, MAX_CHARS, clean, oneLine, visibleName } from "../audit/audit.ts";
import { isSubjectId } from "../subject/subject.ts";
import { RECORD_GRACE_SECONDS, isGrantId } from "./grant.ts";

export { RECORD_GRACE_SECONDS, isGrantId };

/** Fermata's routes under the host (D-44): the issuer's path and its endpoints, and RFC 8414's metadata URL for it. */
export const OAUTH_PATHS = Object.freeze({
  issuer: "/oauth",
  authorize: "/oauth/authorize",
  token: "/oauth/token",
  register: "/oauth/register",
  metadata: "/.well-known/oauth-authorization-server/oauth",
});


/**
 * The most bytes Fermata reads of a request to /oauth/token (a code
 * exchange, a refresh or an RFC 7009 revocation): a form of a few short
 * fields, so 16 KiB is far above any genuine one. Larger is refused (413)
 * before the library reads it.
 */
export const MAX_TOKEN_REQUEST_BYTES = 16 * 1024;

type Ok<T> = { readonly ok: true; readonly value: T };
type No = { readonly ok: false };
export type Made<T> = Ok<T> | No;
const NO: No = Object.freeze({ ok: false as const });
const ok = <T>(value: T): Ok<T> => Object.freeze({ ok: true as const, value });

export type ServerConfig = { readonly issuer: string; readonly resource: string; readonly lifetimes: Lifetimes; readonly liveMotifs: readonly string[] };

/** The Public scope set narrowed to the live Motifs (D-379): what Fermata offers. */
export function livePublicScopes(liveMotifs: readonly string[]): Made<readonly string[]> {
  const pub = publicScopes();
  if (!pub.ok) return NO;
  const live = liveScopes(pub.value.join(" "), liveMotifs);
  return live.ok ? ok(Object.freeze([...live.value])) : NO;
}

/** The library's options as data (the shell adds the callbacks). */
export type ServerOptions = {
  readonly issuer: string;
  readonly resources: readonly string[];
  readonly authorizeEndpoint: string;
  readonly tokenEndpoint: string;
  readonly clientRegistrationEndpoint: string;
  readonly scopesSupported: string[];
  readonly clientIdMetadataDocumentEnabled: true;
  readonly accessTokenTTL: number;
  readonly refreshTokenTTL: number;
  readonly refreshTokenIdleTTL: undefined;
  readonly allowTokenExchangeGrant: false;
  readonly allowPrivateUseRedirectUris: false;
};

/** The library's options for this environment's issuer and resource (drifts 2 to 4, 9); only the live Motifs' Public Scopes are offered (D-379). */
export function authorizationServerOptions(c: ServerConfig): Made<ServerOptions> {
  const scopes = livePublicScopes(c.liveMotifs);
  if (!scopes.ok) return NO;
  const origin = new URL(c.issuer).origin;
  return ok({
    issuer: c.issuer,
    resources: Object.freeze([c.resource]),
    authorizeEndpoint: `${origin}${OAUTH_PATHS.authorize}`,
    tokenEndpoint: `${origin}${OAUTH_PATHS.token}`,
    clientRegistrationEndpoint: `${origin}${OAUTH_PATHS.register}`,
    scopesSupported: [...scopes.value, "offline_access"],
    clientIdMetadataDocumentEnabled: true,
    // The defaults; each Grant's own come from tokenExchangeCallback.
    accessTokenTTL: c.lifetimes.access_token,
    refreshTokenTTL: c.lifetimes.grant_visitor,
    refreshTokenIdleTTL: undefined,
    allowTokenExchangeGrant: false,
    allowPrivateUseRedirectUris: false,
  });
}

export type Subject = { readonly subjectId: string; readonly kind: SubjectKind };

export type Decision =
  | { readonly kind: "Complete"; readonly scopes: readonly string[] }
  | { readonly kind: "Held"; readonly scopes: readonly string[] }
  | { readonly kind: "Refused"; readonly error: "invalid_scope" };

/** What the Owner answers for an app: give it what it asked for, or the agents' Scopes in its place (D-449). A Visitor's is always `asked`. */
export type Choice = "asked" | "agents";

const REFUSED_SCOPE: Decision = Object.freeze({ kind: "Refused" as const, error: "invalid_scope" as const });

/**
 * What an authorization grants. For `asked`: Counterpoint's grant_scopes of
 * the request, narrowed to the live Motifs' Scopes (D-379). A Grant that
 * would hold a Private scope is Held for D-34's TOTP step (FER-0007,
 * FU-474); a malformed request, or one granting nothing, is Refused. For
 * `agents`: exactly the agents' set, Held, when the Subject is the Owner,
 * the request isn't Refused by itself and every Scope of the set is of a
 * live Motif; otherwise Refused, never a part of the set.
 */
export function decideAuthorization(subject: Subject, requestedScope: string | undefined, ownerSubjectId: string, liveMotifs: readonly string[], choice: Choice): Decision {
  const asked = decideAsked(subject, requestedScope, ownerSubjectId, liveMotifs);
  if (choice === "asked" || asked.kind === "Refused") return asked;
  return choice === "agents" ? decideAgents(subject, ownerSubjectId, liveMotifs) : REFUSED_SCOPE;
}

/** The agents' set, whole, for the Owner alone: the checks a release makes (releasableScopes), made before the hold. */
function decideAgents(subject: Subject, ownerSubjectId: string, liveMotifs: readonly string[]): Decision {
  const set = ownerAgentScopes();
  const scopes = set.ok ? releasableScopes(subject.subjectId, set.value.join(" "), ownerSubjectId, liveMotifs) : null;
  return scopes === null ? REFUSED_SCOPE : Object.freeze({ kind: "Held" as const, scopes });
}

function decideAsked(subject: Subject, requestedScope: string | undefined, ownerSubjectId: string, liveMotifs: readonly string[]): Decision {
  const split = splitScopeRequest(requestedScope);
  if (!split.ok) return REFUSED_SCOPE;
  // offline_access is an OAuth-level token (D-195), never a Scope: grant_scopes gets the split's Scopes
  // alone (the Public scope set when the request named none).
  const asked = grantScopes(split.value.scopes.join(" "), subject.subjectId, ownerSubjectId);
  // A Scope of a Motif that isn't live is never granted: the Grant would gain it, unasked, the day that Motif goes live (D-379).
  const granted = asked.ok ? liveScopes(asked.value.join(" "), liveMotifs) : asked;
  const pub = publicScopes();
  if (!granted.ok || !pub.ok || granted.value.length === 0) return REFUSED_SCOPE;
  if (granted.value.some((s) => !pub.value.includes(s))) return Object.freeze({ kind: "Held" as const, scopes: Object.freeze([...granted.value]) });
  return Object.freeze({ kind: "Complete" as const, scopes: Object.freeze([...granted.value]) });
}

/**
 * The Scopes a held Owner Grant may be released with (FER-0007): exactly
 * those stored when it was held, only when the stored Subject is the
 * configured Owner and Counterpoint still lets the Owner hold every one,
 * each of a live Motif (D-379); otherwise null and nothing is released.
 */
export function releasableScopes(storedOwner: string, storedScopes: string, ownerSubjectId: string, liveMotifs: readonly string[]): readonly string[] | null {
  const owner = isOwner(storedOwner, ownerSubjectId);
  if (!owner.ok || !owner.value || storedScopes === "") return null;
  const held = checkHeldScopes(storedScopes, storedOwner, ownerSubjectId);
  if (!held.ok || !checkLiveScopes(storedScopes, liveMotifs).ok) return null;
  return Object.freeze(storedScopes.split(" "));
}

/**
 * The Scopes every token of a Grant carries whatever the client names, or
 * null when the client's own request narrows it. Only an Agent Grant has
 * them (D-449): a standard client repeats the Public Scopes at a refresh,
 * which would leave it `repertoire:read` alone. The library also bounds the
 * answer by the Grant.
 */
export function tokenScopes(grantScopes: string): readonly string[] | null {
  const agents = isOwnerAgents(grantScopes);
  return agents.ok && agents.value ? Object.freeze(grantScopes.split(" ")) : null;
}

export type Client = { readonly id: string; readonly label: string };

/** A Grant's props: the SubjectId, never an email (D-11), and the Lockdown mark read when Lockdown was found off (D-360). */
export type GrantProps = { readonly subjectId: string; readonly kind: SubjectKind; readonly scopes: string; readonly client: Client; readonly lockdownMark: number };

/** A token's props: the Grant's, with its id and fixed expiry; every refresh carries them forward unchanged. */
export type TokenProps = GrantProps & { readonly grantId: string; readonly expiresAt: number };

export function grantProps(subject: Subject, scopes: readonly string[], client: Client, lockdownMark: number): GrantProps {
  return Object.freeze({ subjectId: subject.subjectId, kind: subject.kind, scopes: scopes.join(" "), client: Object.freeze({ id: client.id, label: client.label }), lockdownMark });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** A Grant's props as Fermata wrote them, or null. */
export function readGrantProps(v: unknown): GrantProps | null {
  if (!isObject(v) || !isObject(v["client"])) return null;
  const { subjectId, kind, scopes } = v;
  const { id, label } = v["client"];
  if (typeof subjectId !== "string" || !isSubjectId(subjectId)) return null;
  if (kind !== "Visitor" && kind !== "Owner") return null;
  if (typeof scopes !== "string" || typeof id !== "string" || typeof label !== "string") return null;
  // Props written before Lockdown marks existed have none: mark 0, before any Lockdown (D-360).
  const mark = v["lockdownMark"] === undefined ? 0 : v["lockdownMark"];
  if (!isTime(mark)) return null;
  return grantProps({ subjectId, kind }, scopes === "" ? [] : scopes.split(" "), { id, label }, mark);
}

/** A token's props as Fermata wrote them at the code exchange, or null. */
export function readTokenProps(v: unknown): TokenProps | null {
  const g = readGrantProps(v);
  if (g === null || !isObject(v)) return null;
  const { grantId, expiresAt } = v;
  if (typeof grantId !== "string" || grantNamedId(grantId) === null || !isTime(expiresAt)) return null;
  return Object.freeze({ ...g, grantId, expiresAt });
}

export type CodeExchange = { readonly expiresAt: number; readonly accessTokenTTL: number; readonly refreshTokenTTL: number; readonly newProps: TokenProps };

/** At the code exchange: the Grant's fixed expiry and its first Access token's life from Counterpoint, and the record's life (the Grant's plus the grace). */
export function codeExchange(props: unknown, grantId: string, now: number, lifetimes: Lifetimes): Made<CodeExchange> {
  const g = readGrantProps(props);
  if (g === null || grantNamedId(grantId) === null) return NO;
  const expiresAt = grantExpiresAt(now, g.kind, lifetimes);
  if (!expiresAt.ok) return NO;
  const life = accessTokenLifetime(expiresAt.value, now, lifetimes);
  if (!life.ok || life.value === null) return NO;
  return ok({
    expiresAt: expiresAt.value,
    accessTokenTTL: life.value,
    refreshTokenTTL: expiresAt.value - now + RECORD_GRACE_SECONDS,
    newProps: Object.freeze({ ...g, grantId, expiresAt: expiresAt.value }),
  });
}

export type RefreshRule = { readonly kind: "Refresh"; readonly accessTokenTTL: number } | { readonly kind: "Expired" } | { readonly kind: "Invalid" };

/** At refresh: the new Access token's life (Counterpoint's, never past the Grant), or Expired. */
export function refresh(props: unknown, now: number, lifetimes: Lifetimes): RefreshRule {
  const p = readTokenProps(props);
  if (p === null) return Object.freeze({ kind: "Invalid" as const });
  const life = accessTokenLifetime(p.expiresAt, now, lifetimes);
  if (!life.ok) return Object.freeze({ kind: "Invalid" as const });
  if (life.value === null) return Object.freeze({ kind: "Expired" as const });
  return Object.freeze({ kind: "Refresh" as const, accessTokenTTL: life.value });
}

function grantNamedId(id: string): string | null {
  return isGrantId(id) ? id : null;
}

export type Named = { readonly subjectId: string; readonly grantId: string };

/** The `<SubjectId>:<GrantId>` a code or token names (the library's format), shape-checked, or null. */
export function grantNamed(text: unknown): Named | null {
  if (typeof text !== "string") return null;
  const parts = text.split(":");
  if (parts.length !== 3) return null;
  const [subjectId, grantId, secret] = parts;
  if (subjectId === undefined || grantId === undefined || secret === undefined || secret === "") return null;
  if (!isSubjectId(subjectId) || grantNamedId(grantId) === null) return null;
  return Object.freeze({ subjectId, grantId });
}

/** What the TokenAuthority answers Cadence (CAD-0003). */
export type TokenAnswer =
  | { readonly ok: true; readonly subjectId: string; readonly grantId: string; readonly scopes: string; readonly expiresAt: number }
  | { readonly ok: false }
  | { readonly ok: false; readonly locked: true }
  | { readonly ok: false; readonly unavailable: true };

export type Validated = { readonly userId: string; readonly props: unknown; readonly scope: readonly string[]; readonly expiresAt: number };

const REFUSED: TokenAnswer = Object.freeze({ ok: false as const });
/** Lockdown is on (FER-0009, D-360): Cadence answers 503 and reaches no Motif. Cadence's contract test reads this value. */
export const LOCKED_ANSWER: TokenAnswer = Object.freeze({ ok: false as const, locked: true as const });
/** Fermata couldn't check the token (FU-880, D-291): no pass, and no word on the token, so Cadence answers 503 and never 401. Cadence's contract test reads this value. */
export const UNAVAILABLE_ANSWER: TokenAnswer = Object.freeze({ ok: false as const, unavailable: true as const });

/**
 * The answer for a token the library validated: one refusal for anything
 * that doesn't hold together, a Grant that has ended, or a Grant holding a
 * Scope of a Motif that isn't live (D-379: a Grant made before, when every
 * Public Scope was granted, never gains a Motif that goes live later).
 */
export function tokenAnswer(validated: Validated | null, named: Named | null, ended: boolean, ownerSubjectId: string, liveMotifs: readonly string[]): TokenAnswer {
  if (validated === null || named === null || ended) return REFUSED;
  const p = readTokenProps(validated.props);
  if (p === null) return REFUSED;
  if (validated.userId !== named.subjectId || p.subjectId !== named.subjectId) return REFUSED;
  if (p.grantId !== named.grantId) return REFUSED;
  if (!isTime(validated.expiresAt)) return REFUSED;
  const scopes = validated.scope.join(" ");
  if (scopes === "") return REFUSED;
  const held = checkHeldScopes(scopes, p.subjectId, ownerSubjectId);
  if (!held.ok) return REFUSED;
  if (!checkLiveScopes(scopes, liveMotifs).ok) return REFUSED;
  return Object.freeze({ ok: true as const, subjectId: p.subjectId, grantId: p.grantId, scopes, expiresAt: validated.expiresAt });
}

/** What the request in hand proved about a Grant's end (drift 8). Absence of a record proves nothing. */
/** What the request in hand proves. `refresh_reused`: a refresh token retired by a rotation came back (FU-725, D-357). `subject_revoked` and `owner_revoked` are the Grants page's revokes (D-325, D-326). */
/** `scope_not_live`: a refresh of a Grant holding a Scope of a Motif that isn't live (D-379); it ends as `revoked`. */
export type Proof = "second_redemption" | "code_replayed" | "client_mismatch" | "refresh_revoked" | "refresh_reused" | "expired" | "subject_revoked" | "owner_revoked" | "scope_not_live";

/** The end entry a proof allows: only for a Grant with a `granted` entry and no end entry yet. */
export function endEntry(proof: Proof | null, state: { readonly granted: boolean; readonly ended: boolean }): EndEvent | null {
  if (proof === null || !state.granted || state.ended) return null;
  if (proof === "expired") return "expired";
  return proof === "owner_revoked" ? "revoked_by_owner" : "revoked";
}

/**
 * A client's name as its Client label: plain text the Audit log can hold,
 * never missing or blank, and on one line (a client without one is refused
 * before sign-in). Those two rules are beside the Audit log's `clean` and not
 * in it, so a Grant or hold already recorded under such a name can still be
 * ended and logged. A name may look like a web address, since real apps are
 * named that way: whatever shows it must show it as text, never as a link.
 */
export function clientLabel(name: unknown): Made<string> {
  if (typeof name !== "string" || !clean(name, MAX_CHARS.client_name) || !visibleName(name) || !oneLine(name)) return NO;
  return ok(name);
}

/** Whether the Audit log can hold this client id (drift 7). */
export function clientIdFits(id: unknown): boolean {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_CHARS.client_id;
}

/** A Grant's refresh token ids as the library holds them (SHA-256 hex), before a refresh. */
export type RefreshIds = { readonly current: string | null; readonly previous: string | null };

/** The ids a rotation spends for good: `first` are recorded before the library rotates, `last` after it has. */
export type Retired = { readonly first: readonly string[]; readonly last: readonly string[] };

/**
 * What a refresh with the `presented` token retires (FU-725, FU-734, D-357),
 * or null when the record names it in neither slot. Presenting the current
 * token retires the previous one. Presenting the previous one (the library's
 * grace for a lost response) retires the current one, which its holder then
 * can't use, and the presented one too: the library keeps it in the previous
 * slot, so only its retirement makes the grace one step.
 *
 * The token leaving the record goes first (FU-944): afterwards the record no
 * longer names it, so a retry couldn't. The presented one goes last: until
 * its client has new tokens, it must still work.
 */
export function retiredByRefresh(before: RefreshIds, presented: string): Retired | null {
  const { current, previous } = before;
  if (current !== null && presented === current) return { first: previous !== null && previous !== presented ? [previous] : [], last: [] };
  if (previous !== null && presented === previous) return { first: current !== null ? [current] : [], last: [presented] };
  return null;
}
