// Cadence's log lines, through @polyphony/logging (OPS-0004 PR 4b, D-305):
// one line per request plus the routing table's and the registry's lines, a
// closed list of outcomes and the logger's narrow fields only. Never a token,
// the Access assertion, a CF-Access-* header, claims, Tool arguments, an
// error's message or anything else a client chose: the reason is built from
// code words only (the method map, Cadence's own reasons, binding and
// setting names), and a Tool is named only once Counterpoint matched it to a
// bound Motif.
import { ownerPageCall } from "@polyphony/counterpoint";
import { type Logger, logger } from "@polyphony/logging";

/** Lines for something Cadence can't serve past: through `problem`, so Workers Issues groups them. */
export const PROBLEMS = ["internal", "motif_timeout", "motif_error", "motif_late_failed", "motif_left_out", "motif_breaker_open", "registry_read_failed", "registry_policy_unusable", "registry_unavailable", "limit_unavailable", "last_used_failed", "owner_notice_missing", "owner_notice_unsettled"] as const;
/** Every other outcome. */
export const EVENTS = ["ok", "refused", "preflight", "metadata", "tool_error", "bad_answer", "registry_binding_skipped", "registry_probe_failed", "motif_transition", "limited", "lockdown", "input_required", "form_refused", "motif_late"] as const;

export type CadenceOutcome = (typeof PROBLEMS)[number] | (typeof EVENTS)[number];
export type CadenceLog = Logger<CadenceOutcome>;

const OUTCOMES: readonly CadenceOutcome[] = [...PROBLEMS, ...EVENTS];
const problems: ReadonlySet<string> = new Set(PROBLEMS);

/** MCP methods as code words for the reason; any other method is "other". */
const METHODS: Readonly<Record<string, string>> = Object.freeze({
  initialize: "initialize",
  ping: "ping",
  "tools/list": "tools-list",
  "tools/call": "tools-call",
  "notifications/initialized": "notifications-initialized",
});

/** The chat's own word (OVT-0003): status() has no MCP method, so only a chat line may carry it. */
const CHAT_METHODS: Readonly<Record<string, string>> = Object.freeze({ ...METHODS, status: "status" });

/** The page read's own words (CAD-0011): the page's or its source's line, one line per read, and a draft link's one line (FUG-0019). */
const PAGE_METHODS: Readonly<Record<string, string>> = Object.freeze({ "page-read": "page-read", "source-read": "source-read", "draft-read": "draft-read", read: "read" });

/** Which door a request came through (OVT-0003): set only by code, never from a request. */
export type Door = "mcp" | "chat" | "page" | "owner-page";

/** An Owner page call's name (CAD-0014), from Counterpoint's closed list and never as it was sent. */
function ownerPageWord(name: string): string {
  const listed = ownerPageCall(name);
  return listed.ok ? listed.value.call : "other";
}

export function methodWord(method: string | null, door: Door = "mcp"): string | null {
  if (method === null) return null;
  if (door === "owner-page") return ownerPageWord(method);
  const words = door === "page" ? PAGE_METHODS : door === "chat" ? CHAT_METHODS : METHODS;
  return Object.hasOwn(words, method) ? (words[method] as string) : "other";
}

/** Cadence's logger for an env object; `names` are the Motif and Tool this request may name. */
export function cadenceLog(env: Readonly<Record<string, unknown>>, names: readonly string[] = []): CadenceLog {
  return logger({ worker: "cadence", environment: env["POLYPHONY_ENVIRONMENT"], outcomes: OUTCOMES, names });
}

/** One line for an outcome Cadence names, through `problem` when it can't serve past it. */
export function logCadence(log: CadenceLog, outcome: CadenceOutcome, reason?: string): void {
  const fields = reason === undefined ? {} : { reason };
  if (problems.has(outcome)) log.problem(outcome, fields);
  else log.event(outcome, fields);
}

/** What a request found out, written as one line when it ends. */
export type RequestLog = {
  readonly request_id: string;
  /** /mcp, the chat's PublicChat, its page read or an Owner page call; every reason but /mcp's starts with its door. */
  readonly door: Door;
  /** The JSON-RPC method the body named (mapped to a code word when written). */
  method: string | null;
  /** Whether the body named a Tool at all. */
  toolSent: boolean;
  /** The Motif and Tool, set only once Counterpoint matched the Tool to a bound Motif. */
  motif: string | null;
  tool: string | null;
  status: number | null;
  outcome: CadenceOutcome | null;
  reason: string | null;
  /** A thrown error, logged by its class only. */
  error: unknown;
  duration_ms: number;
};

export function newRequestLog(requestId: string, door: Door = "mcp"): RequestLog {
  return { request_id: requestId, door, method: null, toolSent: false, motif: null, tool: null, status: null, outcome: null, reason: null, error: undefined, duration_ms: 0 };
}

/** A line's reason: its door (none for /mcp), what was asked, and why it ended so. */
function reasonOf(r: RequestLog, why: string | null): string | null {
  const words = [r.door === "mcp" ? null : r.door, methodWord(r.method, r.door), why].filter((s) => s !== null && s !== "");
  return words.length === 0 ? null : words.join(":");
}

/** The request's one line. */
export function writeRequestLog(env: Readonly<Record<string, unknown>>, r: RequestLog): void {
  const names = [r.motif, r.tool].filter((n): n is string => n !== null);
  const log = cadenceLog(env, names);
  const fields = {
    request_id: r.request_id,
    motif: r.motif,
    tool: r.tool ?? (r.toolSent ? "unknown" : null),
    reason: reasonOf(r, r.reason),
    status: r.status,
    duration_ms: r.duration_ms,
  };
  if (r.error !== undefined) log.error(r.error, fields);
  else if (r.outcome !== null && problems.has(r.outcome)) log.problem(r.outcome, fields);
  else log.event(r.outcome ?? "ok", fields);
}

/**
 * One line for a write that ended after Cadence stopped waiting for it
 * (CAD-0013), beside the request's own line and with its request id. `end`
 * is a code word: the outcome its answer maps to, or that it threw or was
 * cut. Never the answer or the error.
 */
export function writeLateLine(env: Readonly<Record<string, unknown>>, r: RequestLog, end: CadenceOutcome | "threw" | "cut", durationMs: number): void {
  const names = [r.motif, r.tool].filter((n): n is string => n !== null);
  const fields = {
    request_id: r.request_id,
    motif: r.motif,
    tool: r.tool,
    reason: reasonOf(r, end),
    duration_ms: durationMs,
  };
  const log = cadenceLog(env, names);
  if (end === "threw" || end === "cut") log.problem("motif_late_failed", fields);
  else log.event("motif_late", fields);
}

/** One line when Fermata didn't take how a noticed call ended (D-467), with the request's id. Never the slug, the Grant or the notice's id. */
export function writeUnsettledLine(env: Readonly<Record<string, unknown>>, r: RequestLog): void {
  const names = [r.motif, r.tool].filter((n): n is string => n !== null);
  cadenceLog(env, names).problem("owner_notice_unsettled", { request_id: r.request_id, motif: r.motif, tool: r.tool });
}
