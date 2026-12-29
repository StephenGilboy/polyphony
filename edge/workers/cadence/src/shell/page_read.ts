// Cadence's page read (CAD-0011, D-381 to D-386, D-394): Overture hands over
// a Page's Blocks and how long it can wait, and gets back the page's plan
// with each kept Panel's data (readPage); or it names a page source and gets
// back the Page itself (readSource, D-393). No argument names a Scope, Grant, Subject,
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
//   7. the pages' own limit (one count, only when a read is left to make;
//      the home page has one count, all other pages share another),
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
import { type AllowedCall, type CallFailure, type MotifState, type PagePlan, type PanelRead, type Registry, chatModelScopes, copyKey, planPage, planPageSource } from "@polyphony/counterpoint";
import { chatRequestId } from "../domain/chat.ts";
import { MAX_PAGE_ANSWER_BYTES, MAX_PAGE_READS } from "../domain/limits.ts";
import {
  type NotServed,
  PAGE_GRANT,
  type PageCount,
  type PageReadAnswer,
  type PanelReadAnswer,
  type ReadEnd,
  type ReadOutcome,
  type SourceReadAnswer,
  areFreshKeys,
  blocksRefused,
  capValues,
  countOfBlocks,
  countOfSource,
  isDeadline,
  lockdownAnswer,
  motifOfTool,
  readResultOf,
} from "../domain/page_read.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { sendCall } from "./call_motif.ts";
import { checkPageLimit } from "./grant_limit.ts";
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
export type Page = {
  readonly env: Env;
  readonly issuer: string;
  readonly requestId: string;
  readonly view: Extract<SnapshotView, { ok: true }> & { readonly snapshot: { readonly registry: Registry; readonly readAt: number } };
  /** Milliseconds of the page's time left. */
  readonly left: () => number;
};

/** What both methods take beside what to read. Checked here: it comes from another Worker. */
export type Request = { readonly deadlineMs: unknown; readonly freshKeys: unknown; readonly requestId: unknown };

/** What a plan needs, once the request, Lockdown and the registry allow one. */
type Opened = { readonly page: Page; readonly config: Config; readonly fresh: ReadonlySet<string> };

/** Ends a request early: `answer`, with why on its log line. */
type Refuse = <A>(answer: A, reason: string, outcome?: CadenceOutcome) => A;

/** Reads a Page's Panels: steps 1 to 9. */
export function readPage(env: Env, ctx: WaitUntil, blocksText: unknown, request: Request, ceilingMs: number): Promise<PageReadAnswer> {
  return served<PageReadAnswer>(env, ctx, "page-read", [blocksText], request, ceilingMs, async ({ page, config, fresh }, log, refuse) => {
    const { registry } = page.view.snapshot;
    const plan = planPage("public", blocksText as string, boundMotifIds(env), registry);
    if (!plan.ok) {
      if (blocksRefused(plan.error)) return refuse({ lockdown: "off", problem: "bad_request" }, "blocks");
      return refuse({ lockdown: "off", problem: "unavailable" }, `plan:${plan.error.type}`, "internal");
    }
    const { kept, reads, motifs } = readsOf(plan.value, registry);
    const outcomes = await readAll(page, config, countOfBlocks(blocksText as string), reads, fresh, kept.map((k) => k.key), log);
    const panels = kept.map(({ section, key }, i): PanelReadAnswer => ({ section, key, ...(outcomes[i] as ReadOutcome) }));
    return { lockdown: "off", plan: plan.value, motifs, panels };
  });
}

/**
 * Reads a whole Page from its source kind (D-393), which readPage never
 * does: Counterpoint's planPageSource, then the same steps for one read.
 * With its Copy fresh no read is made, but Lockdown and the Motif's state
 * are still this request's, so a Copy never outlives a Disable (D-384).
 */
export function readSource(env: Env, ctx: WaitUntil, kind: unknown, argsText: unknown, request: Request, ceilingMs: number): Promise<SourceReadAnswer> {
  return served<SourceReadAnswer>(env, ctx, "source-read", [kind, argsText], request, ceilingMs, async ({ page, config, fresh }, log, refuse) => {
    const { registry } = page.view.snapshot;
    const planned = planPageSource("public", kind as string, argsText as string, boundMotifIds(env), registry);
    if (!planned.ok) return refuse({ lockdown: "off", problem: "unavailable" }, `plan:${planned.error.type}`, "internal");
    if (planned.value === null) return refuse({ lockdown: "off", plan: "not_found" }, "not_found", "ok");
    const { key, read, state } = readOf(kind as string, planned.value, registry);
    const [outcome] = await readAll(page, config, countOfSource(argsText as string), new Map([[key, read]]), fresh, [key], log);
    return { lockdown: "off", state, key, ...(outcome as ReadOutcome) };
  });
}

/** Steps 1 to 3 around `body`, and the request's one log line however it ends. `texts` must all be text. */
export async function served<A>(
  env: Env,
  ctx: WaitUntil,
  method: "page-read" | "source-read" | "draft-read",
  texts: readonly unknown[],
  request: Request,
  ceilingMs: number,
  body: (opened: Opened, log: RequestLog, refuse: Refuse) => Promise<A>,
): Promise<A | NotServed> {
  const started = Date.now();
  const log = newRequestLog(chatRequestId(request.requestId, () => crypto.randomUUID()), "page");
  log.method = method;
  const refuse: Refuse = (answer, reason, outcome = "refused") => {
    log.outcome = outcome;
    log.reason = reason;
    return answer;
  };
  let answer: A | NotServed;
  try {
    const opened = await open(env, ctx, texts, request, ceilingMs, started, log, refuse);
    answer = "page" in opened ? await body(opened, log, refuse) : opened;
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

async function open(env: Env, ctx: WaitUntil, texts: readonly unknown[], { deadlineMs, freshKeys }: Request, ceilingMs: number, started: number, log: RequestLog, refuse: Refuse): Promise<Opened | NotServed> {
  if (!texts.every((t) => typeof t === "string") || !isDeadline(deadlineMs) || !areFreshKeys(freshKeys)) return refuse({ problem: "bad_request" }, "arguments");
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
  return { page: { env, issuer: config.value.issuer, requestId: log.request_id, view: { ...view, snapshot }, left }, config: config.value, fresh: new Set(freshKeys) };
}

/** The plan's Panels that read something, their different reads by Copy key in the Page's order, and their Motifs' states. */
function readsOf(plan: PagePlan, registry: Registry): { kept: KeptPanel[]; reads: Map<string, Read>; motifs: Record<string, MotifState> } {
  const kept: KeptPanel[] = [];
  const reads = new Map<string, Read>();
  const motifs: Record<string, MotifState> = {};
  for (const item of plan.type === "page" ? plan.items : []) {
    if (item.type !== "panel" || item.read === undefined || item.read === null) continue;
    const { key, read, state } = readOf(item.kind, item.read, registry);
    kept.push({ section: item.section, key });
    // The same key is the same kind and arguments, so a repeat is the same read, in its first place.
    reads.set(key, read);
    motifs[read.motif] = state;
  }
  return { kept, reads, motifs };
}

/** A planned read, its Copy key and its Motif's state. Counterpoint planned it, so it has a key and its Motif is in the registry. */
function readOf(kind: string, read: PanelRead, registry: Registry): { key: string; read: Read; state: MotifState } {
  const key = copyKey(kind, read.args, "public");
  const motif = motifOfTool(read.tool);
  const health = registry.motifs[motif];
  if (!key.ok || key.value === null || health === undefined) throw new Error("a planned read has no Copy key or Motif state");
  return { key: key.value, read: { kind, motif, read }, state: health.state };
}

/** Steps 5 to 9 for `reads`: the outcome of each of `keys`, in order. */
async function readAll(page: Page, config: Config, count: PageCount, reads: ReadonlyMap<string, Read>, fresh: ReadonlySet<string>, keys: readonly string[], log: RequestLog): Promise<ReadOutcome[]> {
  const outcomes = await makeReads(page, config, count, new Map([...reads].filter(([key]) => !fresh.has(key))), log);
  const [freshCopy, overCeiling] = [readResultOf({ end: "fresh_copy" }), readResultOf({ end: "over_ceiling" })];
  const capped = capValues(keys.map((key) => (fresh.has(key) ? freshCopy : (outcomes.get(key) ?? overCeiling))), MAX_PAGE_ANSWER_BYTES);
  if (capped.some((o) => o.code === "page_too_large")) log.reason = "page_too_large";
  return capped;
}

/** Makes the page's reads, up to its ceiling and behind the pages' limit: each one's outcome by Copy key. A key left out is past the ceiling. */
async function makeReads(page: Page, config: Config, count: PageCount, reads: ReadonlyMap<string, Read>, log: RequestLog): Promise<Map<string, ReadOutcome>> {
  const wanted = [...reads].slice(0, MAX_PAGE_READS);
  if (wanted.length === 0) return new Map();
  if (wanted.length < reads.size) log.reason = "over_ceiling";
  const stopped = (end: "limited" | "unavailable" | "deadline", outcome: CadenceOutcome, reason: string) => {
    log.outcome = outcome;
    log.reason = reason;
    const all = readResultOf(end === "deadline" ? { end, sent: false } : { end });
    return new Map(wanted.map(([key]) => [key, all]));
  };
  const ready = await readyToRead(page, config, count);
  if (!ready.ok) return stopped(ready.end, ready.outcome, ready.reason);
  const { keys } = ready;
  const scopes = chatModelScopes();
  if (!scopes.ok) return stopped("unavailable", "internal", "scopes");

  const ended = await Promise.all(wanted.map(([, r]) => loggedRead(page, r, scopes.value.join(" "), keys)));
  recordReads(page, wanted.map(([, r], i) => ({ motif: r.motif, end: (ended[i] as Ended).end.end })));
  return new Map(wanted.map(([key], i) => [key, (ended[i] as Ended).outcome]));
}

type Ready = { readonly ok: true; readonly keys: Keys } | { readonly ok: false; readonly end: "limited" | "unavailable" | "deadline"; readonly outcome: CadenceOutcome; readonly reason: string };

/** Step 7: one count for the page, before any Motif is contacted, then the claim keys. */
export async function readyToRead(page: Page, config: Config, count: PageCount): Promise<Ready> {
  const stopped = (end: "limited" | "unavailable" | "deadline", outcome: CadenceOutcome, reason: string) => ({ ok: false, end, outcome, reason }) as const;
  const limit = await within(checkPageLimit(page.env, count), page.left(), "page limit").catch(() => null);
  if (limit === null) return stopped("deadline", "limit_unavailable", "deadline");
  if ("unavailable" in limit) return stopped("unavailable", "limit_unavailable", "page_limit");
  if (!limit.allowed) return stopped("limited", "limited", "page_limit");
  const keys = await keysFor(page.env, config);
  return keys.ok ? { ok: true, keys } : stopped("unavailable", "refused", keys.reason);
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
  const allowed = routing.motifs.chatCheckCall(context, r.read.tool, now, { lockedDown: false, snapshot, breakers: breakersFor(env) }, policy);
  if (!allowed.ok) return { end: "not_allowed", error: allowed.error, held: routing.bindingOf.has(r.motif) };
  const sent = await sendRead(page, allowed.value, r.read.args, keys);
  return sent.end === "answer" ? { ...sent, kind: r.kind } : sent;
}

/** Sends a call that Counterpoint allowed, within the page's time. */
export async function sendRead(page: Page, allowed: AllowedCall, args: unknown, keys: Keys): Promise<{ readonly end: "answer"; readonly text: unknown } | Extract<ReadEnd, { end: "unrouted" | "deadline" | "transport" | "internal" }>> {
  const binding = page.view.routing.bindingOf.get(allowed.motif);
  if (binding === undefined) return { end: "unrouted" };
  const time = page.left();
  if (time === 0) return { end: "deadline", sent: false };
  // No client is behind a page, so the Motif is told of no forms (CAD-0012).
  const sent = await sendCall(page.env, binding, allowed, args, keys.signer, time, null);
  if (sent.got === "answer") return { end: "answer", text: sent.text };
  if (sent.got === "not_signed" || sent.got === "not_sendable" || sent.got === "not_noticed") return { end: "internal" };
  return sent.failure === "Timeout" ? { end: "deadline", sent: true } : { end: "transport" };
}

/** Folds the page's settled reads into the breaker /mcp shares: at most one record per Motif, and none for a timeout (D-394). */
export function recordReads(page: Page, reads: readonly { motif: string; end: ReadEnd["end"] }[]): void {
  const records = new Map<string, CallFailure | null>();
  for (const { motif, end } of reads) {
    if (end === "answer") records.set(motif, null);
    else if (end === "transport" && !records.has(motif)) records.set(motif, "Transport");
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
