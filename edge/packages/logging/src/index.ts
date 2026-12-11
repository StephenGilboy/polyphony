// The one logger every Worker writes through (OPS-0004, D-305). A line is
// JSON with request_id, worker, environment and outcome first, then only the
// fields below, each bound to one narrow kind. There is no free text and no
// free id: the ids come only from claims Counterpoint verified (or the
// platform's request UUID), names and outcomes from the Worker's own closed
// lists, reasons are code words, numbers are integers. The id kinds are
// nominal: VerifiedClaims only verifyClaims makes (and the spec's `verified`
// check refuses any other object at runtime), LoggableKid only Counterpoint's
// loggableKid, and profile_version only the Worker's own version brand (V:
// Tonic's ProfileVersion, made from its digest). A value that fails its
// kind is written as "invalid"; a key the type doesn't know doesn't compile
// and, at runtime, is dropped and counted (`dropped`).
import type { LoggableKid, VerifiedClaims } from "@polyphony/counterpoint";

export const ENVIRONMENTS = ["local", "staging", "production"] as const;
export const COUNT_NAMES = ["items", "hits", "appended", "synced"] as const;
export type CountName = (typeof COUNT_NAMES)[number];

/** Error classes the platform throws; any other is written as "other". The message is never written. */
export const ERROR_CLASSES = ["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "DOMException"] as const;

/**
 * A line's fields. V is the Worker's Profile version brand (Tonic passes its
 * ProfileVersion); with the default, never, no Worker but Tonic can write
 * `profile_version` at all.
 */
export type Fields<V extends string = never> = {
  /** Verified claims: writes request_id, subject and grant_id (null: all three null). */
  readonly claims?: VerifiedClaims | null;
  /** The platform's request id (crypto.randomUUID), when there are no claims. */
  readonly request_id?: string;
  /** An UnknownKey refusal's key id. */
  readonly kid?: LoggableKid | null;
  readonly motif?: string | null;
  /** A Tool the Worker lists, or "unknown" for any other name a caller sent. */
  readonly tool?: string | null;
  /** Code words joined by ":" (Counterpoint's error types, config problems), never a value. */
  readonly reason?: string | null;
  readonly status?: number | null;
  readonly duration_ms?: number;
  readonly count?: number;
  readonly counts?: Readonly<Record<CountName, number>>;
  /** A signed Profile version: its SHA-256, base64url. */
  readonly profile_version?: V | null;
};

export type LoggerSpec<O extends string> = {
  readonly worker: string;
  /** The Worker's POLYPHONY_ENVIRONMENT, as read. */
  readonly environment: unknown;
  readonly outcomes: readonly O[];
  /** The Motif and Tool names this Worker may name. */
  readonly names?: readonly string[];
  /** Whether a reason may hold a parser's path into signed config (Tonic). */
  readonly paths?: boolean;
  /**
   * Counterpoint's isVerifiedClaims, for a Worker that logs claims: only
   * claims it accepts write their ids; without it, every claims field is
   * "invalid". (Injected, so a Worker without claims doesn't load Counterpoint.)
   */
  readonly verified?: (v: unknown) => boolean;
};

export type Logger<O extends string, V extends string = never> = {
  event(outcome: O, fields?: Fields<V>): void;
  /** Like event, but through console.error, for a line Workers Issues should group (a Worker that can't serve). */
  problem(outcome: O, fields?: Fields<V>): void;
  /** For an entry point's catch: outcome "error" and only the error's class, through console.error. */
  error(e: unknown, fields?: Fields<V>): void;
};

const INVALID = "invalid";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{1,64}$/; // ids.rs: grant ids
const SUBJECT = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/; // ids.rs: SubjectId (32 bytes, so the last character has 4 free bits)
const CHAT_SUBJECT = "chat"; // ids.rs: Subject::Chat
const KID = /^[a-z0-9-]{1,32}$/;
const VERSION = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
// A code word (snake or kebab case, PascalCase, or an upper-case constant
// such as an E_* code or a config key) is shorter than any token, and has no
// dot, @, slash or space.
const WORD = /^(?:[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)*|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)$/;
// An IPv6 address is hex groups of up to four: no such part is a word.
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;
const PATH = /^[a-z_][a-z0-9_]{0,31}(?:\[\d{1,4}\]|\.[a-z_][a-z0-9_]{0,31}){0,15}$/;
const KNOWN = new Set(["claims", "request_id", "kid", "motif", "tool", "reason", "status", "duration_ms", "count", "counts", "profile_version"]);

const str = (v: unknown, re: RegExp): string => (typeof v === "string" && re.test(v) ? v : INVALID);
const orNull = (v: unknown, f: (v: unknown) => unknown): unknown => (v === null ? null : f(v));
const int = (v: unknown, min: number, max: number): number | string =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : INVALID;
const listed = (v: unknown, list: readonly string[]): string => (typeof v === "string" && list.includes(v) ? v : INVALID);

function reasonOf(v: unknown, paths: boolean): string {
  if (typeof v !== "string" || v.length > 128) return INVALID;
  const ok = v.split(":").every((s) => s === "" || (!HEX_GROUP.test(s) && ((s.length <= 32 && WORD.test(s)) || (paths && PATH.test(s)))));
  return ok && v !== "" ? v : INVALID;
}

function idsOf(claims: unknown, verified: (v: unknown) => boolean): Record<string, unknown> {
  if (claims === null) return { request_id: null, subject: null, grant_id: null };
  if (!verified(claims)) return { request_id: INVALID, subject: INVALID, grant_id: INVALID };
  const c = (claims as { claims: { request?: unknown; subject?: unknown; grant?: unknown } }).claims;
  const subject = c.subject === CHAT_SUBJECT ? CHAT_SUBJECT : str(c.subject, SUBJECT);
  return { request_id: str(c.request, UUID), subject, grant_id: str(c.grant, OPAQUE_ID) };
}

function countsOf(v: unknown): Record<string, unknown> | string {
  if (v === null || typeof v !== "object") return INVALID;
  return Object.fromEntries(COUNT_NAMES.map((n) => [n, int((v as Record<string, unknown>)[n], 0, Number.MAX_SAFE_INTEGER)]));
}

function errorClass(e: unknown): string {
  const name = e instanceof Error || (typeof DOMException === "function" && e instanceof DOMException) ? e.constructor.name : undefined;
  return (ERROR_CLASSES as readonly string[]).includes(name ?? "") ? (name as string) : "other";
}

export function logger<O extends string, V extends string = never>(spec: LoggerSpec<O>): Logger<O, V> {
  const environment = listed(spec.environment, ENVIRONMENTS);
  const names = spec.names ?? [];
  const paths = spec.paths === true;
  const verified = spec.verified ?? (() => false);
  const tools = [...names, "unknown"];
  const outcomes: readonly string[] = [...spec.outcomes, "error"];

  function line(outcome: unknown, fields: Fields<V> | undefined, extra: Record<string, unknown>): string {
    const f = (fields ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = { request_id: null, worker: spec.worker, environment, outcome: listed(outcome, outcomes) };
    if ("request_id" in f) out["request_id"] = str(f["request_id"], UUID);
    if ("claims" in f) Object.assign(out, idsOf(f["claims"], verified), "request_id" in f && f["claims"] === null ? { request_id: out["request_id"] } : {});
    for (const [k, v] of Object.entries(f)) {
      if (k === "motif") out[k] = orNull(v, (x) => listed(x, names));
      else if (k === "tool") out[k] = orNull(v, (x) => listed(x, tools));
      else if (k === "kid") out[k] = orNull(v, (x) => str(x, KID));
      else if (k === "reason") out[k] = orNull(v, (x) => reasonOf(x, paths));
      else if (k === "status") out[k] = orNull(v, (x) => int(x, 100, 599));
      else if (k === "duration_ms" || k === "count") out[k] = int(v, 0, Number.MAX_SAFE_INTEGER);
      else if (k === "counts") out[k] = countsOf(v);
      else if (k === "profile_version") out[k] = orNull(v, (x) => str(x, VERSION));
    }
    Object.assign(out, extra);
    const dropped = Object.keys(f).filter((k) => !KNOWN.has(k)).length;
    if (dropped > 0) out["dropped"] = dropped;
    return JSON.stringify(out);
  }

  return {
    event: (outcome, fields) => console.log(line(outcome, fields, {})),
    problem: (outcome, fields) => console.error(line(outcome, fields, {})),
    error: (e, fields) => console.error(line("error", fields, { error: errorClass(e) })),
  };
}
