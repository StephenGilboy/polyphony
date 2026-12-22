// Cadence's page read (CAD-0011, D-381 to D-386, D-394): Overture hands over
// a Page's Blocks and how long it can wait, and gets back the page's plan
// with each kept Panel's data. No argument names a Scope, Grant, Subject,
// tier or Tool: the Viewer is the public one, built in Counterpoint, and the
// claims carry the chat Subject, the Grant `page` and the chat model's
// Scopes. No model runs.
//
// In order, all within the page's time (its deadline or MOTIF_TIMEOUT_MS,
// whichever is less, from the moment the call arrives):
//   1. the arguments' types: bad_request;
//   2. the environment and Cadence's config: unavailable;
//   3. Lockdown, asked of Fermata, and this isolate's registry snapshot, at
//      the same time. Anything but "off" ends here, with no plan and no
//      Motif contacted; so does no usable snapshot;
//   4. Counterpoint's planPage: a Panel the Viewer can't see is absent from
//      everything below, the answer and the log;
//   5. each kept Panel's Copy key; Panels with the same key share one read,
//      and one whose key Overture says it holds fresh isn't read at all. A
//      key that matches no kept Panel changes nothing;
//   6. at most MAX_PAGE_READS reads, in the Page's order;
//   7. the page's own limit (one count, only when a read is left to make),
//      then the claim keys: a refusal fails the reads, not the page;
//   8. the reads, in parallel: chatCheckCall, the Motif, checkPanelAnswer;
//   9. the values, in the Page's order, up to MAX_PAGE_ANSWER_BYTES.
//
// The breaker /mcp shares (D-394): once the reads settle, each Motif gets at
// most one record, an answer if any came, else one thrown call. A timeout is
// never recorded: a page gives up long before Cadence would.
//
// One log line for the page and one per read tried, naming only the Motif,
// its Tool and a code: never the Blocks, arguments, Copy keys, answer text
// or how many Panels were left out.
import { type CallFailure, type MotifState, type PagePlan, type PanelRead, type Registry, chatModelScopes, copyKey, planPage } from "@polyphony/counterpoint";
import { chatRequestId } from "../domain/chat.ts";
import { MAX_PAGE_ANSWER_BYTES, MAX_PAGE_READS } from "../domain/limits.ts";
import {
  PAGE_GRANT,
  type PageReadAnswer,
  type PanelReadAnswer,
  type ReadEnd,
  type ReadOutcome,
  areFreshKeys,
  blocksRefused,
  capValues,
  isDeadline,
  lockdownAnswer,
  motifOfTool,
  readResultOf,
} from "../domain/page_read.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { sendCall } from "./call_motif.ts";
import { checkGrantLimit } from "./grant_limit.ts";
import { keysFor } from "./keys.ts";
import { askLockdown } from "./lockdown.ts";
import { type CadenceOutcome, type RequestLog, newRequestLog, writeRequestLog } from "./log.ts";
import { type WaitUntil, configFor } from "./mcp.ts";
import { boundMotifIds } from "./motifs.ts";
import { type SnapshotView, snapshotFor } from "./registry/snapshot.ts";
import { within } from "./within.ts";

type Env = Record<string, unknown>;
type Config = Extract<ReturnType<typeof configFor>, { ok: true }>["value"];
type Keys = Extract<Awaited<ReturnType<typeof keysFor>>, { ok: true }>;

/** One read to make, for every kept Panel with its Copy key. */
type Read = { readonly kind: string; readonly motif: string; readonly read: PanelRead };
type KeptPanel = { readonly section: number; readonly key: string };

/** What every read of one page shares. */
type Page = {
  readonly env: Env;
  readonly issuer: string;
  readonly requestId: string;
  readonly view: Extract<SnapshotView, { ok: true }> & { readonly snapshot: { readonly registry: Registry; readonly readAt: number } };
  /** Milliseconds of the page's time left. */
  readonly left: () => number;
};

export async function readPage(env: Env, ctx: WaitUntil, blocksText: unknown, deadlineMs: unknown, freshKeys: unknown, requestId: unknown, ceilingMs: number): Promise<PageReadAnswer> {
  const started = Date.now();
  const log = newRequestLog(chatRequestId(requestId, () => crypto.randomUUID()), "page");
  log.method = "page-read";
  let answer: PageReadAnswer;
  try {
    answer = await pageRead(env, ctx, blocksText, deadlineMs, freshKeys, ceilingMs, started, log);
  } catch (e) {
    log.outcome = "internal";
    log.reason = "exception";
    log.error = e;
    answer = { problem: "unavailable" };
  }
  log.outcome ??= "ok";
  log.duration_ms = Date.now() - started;
  writeRequestLog(env, log);
  return answer;
}

async function pageRead(env: Env, ctx: WaitUntil, blocksText: unknown, deadlineMs: unknown, freshKeys: unknown, ceilingMs: number, started: number, log: RequestLog): Promise<PageReadAnswer> {
  const refuse = <A extends PageReadAnswer>(answer: A, reason: string, outcome: CadenceOutcome = "refused"): A => {
    log.outcome = outcome;
    log.reason = reason;
    return answer;
  };
  if (typeof blocksText !== "string" || !isDeadline(deadlineMs) || !areFreshKeys(freshKeys)) return refuse({ problem: "bad_request" }, "arguments");
  const endsAt = started + Math.min(deadlineMs, ceilingMs);
  const left = () => Math.max(0, endsAt - Date.now());

  const environment = env["POLYPHONY_ENVIRONMENT"];
  if (environment !== "local" && environment !== "staging" && environment !== "production") return refuse({ problem: "unavailable" }, "unavailable");
  const config = configFor(env);
  if (!config.ok) return refuse({ problem: "unavailable" }, "config");

  // Both at once. A read of the registry this page starts is handed to waitUntil as it starts, so it
  // outlives a page that ends first, for the MCP calls that joined it.
  const reading = snapshotFor(env, started, undefined, { waitMs: left(), onRead: (read) => ctx.waitUntil(read) });
  // Awaited only once Lockdown is off: a fault before that must not become an unhandled rejection.
  reading.catch(() => {});
  const lockdown = lockdownAnswer(await askLockdown(env, left()));
  if (lockdown !== "off") return refuse({ lockdown }, "lockdown", "lockdown");
  const view = await reading;
  if (!view.ok) return refuse({ lockdown, problem: "unavailable" }, view.reason);
  const { snapshot } = view;
  if (snapshot === null || view.freshness === "Unusable") return refuse({ lockdown, problem: "unavailable" }, "registry_unavailable");

  const plan = planPage("public", blocksText, boundMotifIds(env), snapshot.registry);
  if (!plan.ok) {
    if (blocksRefused(plan.error)) return refuse({ lockdown, problem: "bad_request" }, "blocks");
    return refuse({ lockdown, problem: "unavailable" }, `plan:${plan.error.type}`, "internal");
  }
  const { kept, reads, motifs } = readsOf(plan.value, snapshot.registry);
  const page: Page = { env, issuer: config.value.issuer, requestId: log.request_id, view: { ...view, snapshot }, left };
  const fresh = new Set(freshKeys);
  const outcomes = await readAll(page, config.value, new Map([...reads].filter(([key]) => !fresh.has(key))), log);
  const [freshCopy, overCeiling] = [readResultOf({ end: "fresh_copy" }), readResultOf({ end: "over_ceiling" })];
  const all = kept.map(({ key }) => (fresh.has(key) ? freshCopy : (outcomes.get(key) ?? overCeiling)));
  const capped = capValues(all, MAX_PAGE_ANSWER_BYTES);
  if (capped.some((o) => o.code === "page_too_large")) log.reason = "page_too_large";
  const panels = kept.map(({ section, key }, i): PanelReadAnswer => ({ section, key, ...(capped[i] as ReadOutcome) }));
  return { lockdown, plan: plan.value, motifs, panels };
}

/** The plan's Panels that read something, their different reads by Copy key in the Page's order, and their Motifs' states. */
function readsOf(plan: PagePlan, registry: Registry): { kept: KeptPanel[]; reads: Map<string, Read>; motifs: Record<string, MotifState> } {
  const kept: KeptPanel[] = [];
  const reads = new Map<string, Read>();
  const motifs: Record<string, MotifState> = {};
  for (const item of plan.type === "page" ? plan.items : []) {
    if (item.type !== "panel" || item.read === undefined || item.read === null) continue;
    const key = copyKey(item.kind, item.args, "public");
    const motif = motifOfTool(item.read.tool);
    const health = registry.motifs[motif];
    // Counterpoint kept this Panel, so it has a key and its Motif is in the registry.
    if (!key.ok || key.value === null || health === undefined) throw new Error("a kept Panel has no Copy key or Motif state");
    kept.push({ section: item.section, key: key.value });
    // The same key is the same kind and arguments, so a repeat is the same read, in its first place.
    reads.set(key.value, { kind: item.kind, motif, read: item.read });
    motifs[motif] = health.state;
  }
  return { kept, reads, motifs };
}

/** Makes the page's reads, up to its ceiling and behind its own limit: each one's outcome by Copy key. A key left out is past the ceiling. */
async function readAll(page: Page, config: Config, reads: ReadonlyMap<string, Read>, log: RequestLog): Promise<Map<string, ReadOutcome>> {
  const wanted = [...reads].slice(0, MAX_PAGE_READS);
  if (wanted.length === 0) return new Map();
  if (wanted.length < reads.size) log.reason = "over_ceiling";
  const stopped = (end: "limited" | "unavailable" | "deadline", outcome: CadenceOutcome, reason: string) => {
    log.outcome = outcome;
    log.reason = reason;
    const all = readResultOf(end === "deadline" ? { end, sent: false } : { end });
    return new Map(wanted.map(([key]) => [key, all]));
  };
  // One count for the page, before any Motif is contacted.
  const limit = await within(checkGrantLimit(page.env, PAGE_GRANT), page.left(), "page limit").catch(() => null);
  if (limit === null) return stopped("deadline", "limit_unavailable", "deadline");
  if ("unavailable" in limit) return stopped("unavailable", "limit_unavailable", "grant_limit");
  if (!limit.allowed) return stopped("limited", "limited", "grant_limit");
  const keys = await keysFor(page.env, config);
  if (!keys.ok) return stopped("unavailable", "refused", keys.reason);
  const scopes = chatModelScopes();
  if (!scopes.ok) return stopped("unavailable", "internal", "scopes");

  const ended = await Promise.all(wanted.map(([, r]) => loggedRead(page, r, scopes.value.join(" "), keys)));
  recordReads(page, wanted.map(([, r], i) => ({ motif: r.motif, end: (ended[i] as Ended).end })));
  return new Map(wanted.map(([key], i) => [key, (ended[i] as Ended).outcome]));
}

type Ended = { readonly end: ReadEnd; readonly outcome: ReadOutcome };

/** One read with its own log line. Never rejects: a fault is this read's failure, not the page's. */
async function loggedRead(page: Page, r: Read, scopes: string, keys: Keys): Promise<Ended> {
  const started = Date.now();
  // The Motif and Tool come from Counterpoint's own list, never from the Page.
  const log: RequestLog = { ...newRequestLog(page.requestId, "page"), method: "read", motif: r.motif, tool: r.read.tool };
  let end: ReadEnd;
  try {
    end = await oneRead(page, r, scopes, keys);
  } catch (e) {
    log.error = e;
    end = { end: "internal" };
  }
  const outcome = readResultOf(end);
  log.outcome = lineOutcome(end, outcome);
  log.reason = outcome.code === "ok" ? null : outcome.code;
  log.duration_ms = Date.now() - started;
  writeRequestLog(page.env, log);
  return { end, outcome };
}

async function oneRead(page: Page, r: Read, scopes: string, keys: Keys): Promise<ReadEnd> {
  const { env, view } = page;
  const { snapshot, routing, policy } = view;
  const now = Math.floor(Date.now() / 1000);
  const context = { issuer: page.issuer, grant: PAGE_GRANT, request: page.requestId, token_scopes: scopes };
  // D-60's one ordered check. Lockdown was answered above (off), so the gate holds it off.
  const claims = routing.motifs.chatCheckCall(context, r.read.tool, now, { lockedDown: false, snapshot, breakers: breakersFor(env) }, policy);
  if (!claims.ok) return { end: "not_allowed", error: claims.error, held: routing.bindingOf.has(r.motif) };
  const binding = routing.bindingOf.get(claims.value.audience);
  if (binding === undefined) return { end: "unrouted" };
  const time = page.left();
  if (time === 0) return { end: "deadline", sent: false };
  // No client is behind a page, so the Motif is told of no forms (CAD-0012).
  const sent = await sendCall(env, binding, { name: r.read.tool, motif: claims.value.audience, claims: claims.value }, r.read.args, keys.signer, time, null);
  if (sent.got === "answer") return { end: "answer", kind: r.kind, text: sent.text };
  if (sent.got === "not_signed") return { end: "internal" };
  return sent.failure === "Timeout" ? { end: "deadline", sent: true } : { end: "transport" };
}

/** Folds the page's settled reads into the breaker /mcp shares: at most one record per Motif, and none for a timeout (D-394). */
function recordReads(page: Page, reads: readonly { motif: string; end: ReadEnd }[]): void {
  const records = new Map<string, CallFailure | null>();
  for (const { motif, end } of reads) {
    if (end.end === "answer") records.set(motif, null);
    else if (end.end === "transport" && !records.has(motif)) records.set(motif, "Transport");
  }
  for (const [motif, failure] of records) recordCall(page.env, motif, failure, Math.floor(Date.now() / 1000), page.view.snapshot.registry.version, page.view.policy);
}

/** A read's log outcome: a clear no or a Motif's error is tool_error, an answer Counterpoint refuses is bad_answer. */
function lineOutcome(end: ReadEnd, outcome: ReadOutcome): CadenceOutcome {
  switch (end.end) {
    case "answer":
      if (outcome.code === "ok") return "ok";
      return ["not_found", "invalid_arguments", "opaque", "motif_error"].includes(outcome.code) ? "tool_error" : "bad_answer";
    case "deadline":
      return end.sent ? "motif_timeout" : "refused";
    case "transport":
      return "motif_error";
    case "internal":
      return "internal";
    default:
      return outcome.code === "internal" ? "internal" : "refused";
  }
}
