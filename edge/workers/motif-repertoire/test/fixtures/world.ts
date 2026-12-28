// Repertoire's test world (REP-0003): the Motif over a real service binding,
// real local D1, claims for repertoire:read, and synthetic Lessons made
// through the binding itself (propose, approval, publish, withdraw under
// the synthetic config), never hand-written JSON. They are stored with the
// Worker's own storeRecord, as REP-0007's seed will.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { type ContextWire, approval, indexRow, propose, publish, withdraw } from "@polyphony/repertoire";
import type { TestClaims } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { repertoireManifest } from "../../src/domain/manifest.ts";
import { type D1Database, RepertoireStore } from "../../src/shell/storage.ts";
import { type MotifRpc, binding, callAs, claimsNow, logsOf, received, type result, sign } from "../helpers.ts";
import { TEST_CONFIG, TEST_OWNER, TEST_VISITOR } from "./config.ts";

export const DB = (env as unknown as { DB: D1Database }).DB;
export const store = new RepertoireStore(DB);
/** Every Tool, the one agents hand Lessons in with included. */
export const TOOLS = repertoireManifest(CONTRACT_VERSION, true).tools.map((t) => t.name);
export const TABLES = ["lessons", "links", "lesson_themes", "lesson_search", "lesson_search_public"] as const;
/** The curation tables a test may empty (REP-0005); curation_log is append-only, so tests count its rows from a mark. */
export const CURATION_TABLES = ["proposals", "approval_requests", "write_guard", "propose_days"] as const;
export const ENVIRONMENT = "staging" as const;
export const TODAY = "2026-12-21";

export type ToolResult = ReturnType<typeof result>;

/** Who calls: the Owner, a Visitor, or the public chat (the claims' Subject; Cadence signs it). */
export const OWNER = { subject: TEST_OWNER } as const;
export const VISITOR = { subject: TEST_VISITOR } as const;
export const CHAT = { subject: "chat" } as const;

export function repertoireClaims(over: Partial<TestClaims> = {}): TestClaims {
  return claimsNow({ audience: "repertoire", scopes: ["repertoire:read"], subject: TEST_VISITOR, ...over });
}

/** Repertoire over a real service binding. */
export const motif: MotifRpc = binding("RepertoireMotif");

/** Calls `tool` with fresh repertoire:read claims (a Visitor's, or `claims`) and `args` (a value, or text as given). */
export async function call(tool: string, args: unknown = {}, claims: Partial<TestClaims> = {}): Promise<ToolResult> {
  const text = typeof args === "string" ? args : JSON.stringify(args);
  return await callAs(motif, repertoireClaims(claims), tool, text);
}

/** The same call, with the log lines it wrote. */
export async function callLogged(tool: string, args: unknown = {}, claims: Partial<TestClaims> = {}): Promise<{ r: ToolResult; lines: string[] }> {
  let r: ToolResult | undefined;
  const lines = await logsOf(async () => {
    r = await call(tool, args, claims);
  });
  return { r: r as ToolResult, lines };
}

/** The ok answer's text. */
export function textOf(r: AnyResult): string {
  if (r.kind !== "ok") throw new Error(`not ok: ${r.kind === "err" ? r.code : r.kind}`);
  return (r.content[0] as { text: string }).text;
}

/**
 * The ok answer's text without its Proposals' references: an import's are
 * random, so one can spell a short word a test says the answer never holds
 * (FU-1067). The Proposals this file puts in the store have fixed ones.
 */
export const wordsOf = (r: AnyResult): string => textOf(r).replace(/\bP-[0-9a-z]{10}\b/g, "");

/** The ok answer's JSON. */
export function body<T = Record<string, unknown>>(r: AnyResult): T {
  return JSON.parse(textOf(r)) as T;
}

/** Empties every table. */
export async function reset(): Promise<void> {
  for (const t of [...TABLES, ...CURATION_TABLES]) await DB.prepare(`DELETE FROM ${t}`).bind().run();
}

/** The Owner's curation claims: the Owner's Subject with repertoire:curate (`over` changes them). */
export function curateClaims(over: Partial<TestClaims> = {}): Partial<TestClaims> {
  return { subject: TEST_OWNER, scopes: ["repertoire:curate"], grant: "g-owner-curation", ...over };
}

/** Calls a curation Tool as the Owner with repertoire:curate (or `claims`). */
export async function curate(tool: string, args: unknown = {}, claims: Partial<TestClaims> = {}): Promise<ToolResult> {
  return call(tool, args, curateClaims(claims));
}

/** The highest curation_log id now: count a call's rows from it. */
export async function logMark(): Promise<number> {
  return (await DB.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM curation_log").first<{ m: number }>())?.m ?? 0;
}

export type LogRow = { subject: string; grant_id: string; request: string; action: string; target: string; detail: string | null };

/** The curation_log rows written after `mark`, oldest first. */
export async function logSince(mark: number): Promise<LogRow[]> {
  const { results } = await DB.prepare("SELECT subject, grant_id, request, action, target, detail FROM curation_log WHERE id > ? ORDER BY id LIMIT 500").bind(mark).all<LogRow>();
  return results;
}

/** Proposal rows by state. */
export async function proposalRows(): Promise<{ reference: string; state: string; stored: string }[]> {
  const { results } = await DB.prepare("SELECT reference, state, stored FROM proposals ORDER BY reference LIMIT 1000").all<{ reference: string; state: string; stored: string }>();
  return results;
}

export type ImportSpec = {
  readonly title?: string;
  readonly learned?: string;
  readonly applies?: string;
  readonly themes?: readonly string[];
  readonly happened?: string;
  readonly audience?: string;
  readonly synthetic?: boolean;
  readonly supersedes?: readonly { id: string; kind: string }[];
  readonly evidence?: readonly Record<string, unknown>[];
};

/** A Proposal as the Owner imports it: JSON text, the shape propose reads. */
export function importText(spec: ImportSpec = {}): string {
  return JSON.stringify({
    title: spec.title ?? "Record a baseline before removing a check",
    what_happened: spec.happened ?? "The local gate took 40 minutes.",
    what_we_learned: spec.learned ?? "Record a baseline first.",
    applies_when: spec.applies ?? "when a check is about to be removed",
    themes: spec.themes ?? ["ci"],
    basis: "measured",
    evidence: spec.evidence ?? [],
    source_label: "Example project",
    happened: "2026-12",
    supersedes: spec.supersedes ?? [],
    ...(spec.audience === undefined ? {} : { audience: spec.audience }),
    ...(spec.synthetic === undefined ? {} : { synthetic: spec.synthetic }),
    review_note: "Worth a look.",
  });
}

/** Rows in each table. */
export async function rowCounts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;
  return out;
}

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`binding refused: ${JSON.stringify(r.error)}`);
  return r.value;
}

function context(n: number, made_by = "import"): ContextWire {
  return { client_id: "c_9", client_name: "Planning laptop", environment: ENVIRONMENT, made_by, random: n.toString(16).padStart(16, "0"), today: TODAY, tool_names: [] };
}

export type LessonSpec = {
  /** Distinct per Lesson: the id comes from it. */
  readonly n: number;
  readonly audience: string;
  readonly title?: string;
  readonly learned?: string;
  readonly themes?: readonly string[];
  /** Its Source label; one TEST_CONFIG doesn't name is made with a config that does. */
  readonly label?: string;
  /** Its Evidence links, at most five; made the same way when TEST_CONFIG doesn't name a host. */
  readonly links?: readonly string[];
  /** Stored Records of the Lessons it supersedes. */
  readonly supersedes?: readonly { id: string; record: string }[];
};

/** Nothing on published Lessons: what the config names is known without. */
const NOTHING_USED = { themes: [], labels: [], sites: [] };

/** A Proposal's stored text, made through the binding's propose (never stored by the Worker: for tamper tests). */
export function proposal(n: number, title: string): string {
  const text = JSON.stringify({
    title,
    what_happened: "The local gate took 40 minutes.",
    what_we_learned: "Record a baseline first.",
    applies_when: "when a check is about to be removed",
    themes: ["ci"],
    basis: "measured",
    evidence: [],
    source_label: "Example project",
    happened: "2026-12",
    supersedes: [],
    review_note: "Worth a look.",
  });
  return ok(propose(TEST_CONFIG, text, [], NOTHING_USED, context(n))).stored;
}

/** TEST_CONFIG with `label` among its Source labels and each link's host among its Evidence hosts: how a stored text gets one the Worker's config doesn't name. */
export function configNaming(label: string, links: readonly string[] = []): string {
  const config = JSON.parse(TEST_CONFIG) as { source_labels: string[]; evidence_hosts: string[] };
  const hosts = links.map((l) => new URL(l).host);
  return JSON.stringify({ ...config, source_labels: [...new Set([...config.source_labels, label])], evidence_hosts: [...new Set([...config.evidence_hosts, ...hosts])] });
}

/** Puts open Proposals with these Source labels in the store, from when the config named each: their references, in order. */
export async function openWithLabels(...labels: readonly string[]): Promise<string[]> {
  return openAs(labels.map((label) => ({ label, links: [] })));
}

/** The same for Proposals with these Evidence links, one list for each. */
export async function openWithLinks(...links: readonly (readonly string[])[]): Promise<string[]> {
  return openAs(links.map((l) => ({ label: "Example project", links: l })));
}

async function openAs(specs: readonly { label: string; links: readonly string[] }[]): Promise<string[]> {
  const rows = specs.map(({ label, links }, i) => {
    const evidence = links.map((link) => ({ link }));
    const text = JSON.stringify({ ...(JSON.parse(importText({ title: `Lesson number ${i}`, evidence })) as object), source_label: label });
    const made = ok(propose(configNaming(label, links), text, [], NOTHING_USED, context(0xabc0 + i)));
    return { reference: made.reference, stored: made.stored, securityChange: false, duplicates: [], day: TODAY, titleKey: made.title_key, learnedKey: made.learned_key };
  });
  const written = await store.importProposals(rows, 200, { subject: TEST_OWNER, grant: "g-owner", request: "req-open" });
  if (written === "changed") throw new Error("not stored");
  return rows.map((r) => r.reference);
}

/** The Grant an agent of the Owner's hands in with. */
export const AGENT_GRANT = "g-owner-agents";

/**
 * Puts a Proposal in the store as an agent's repertoire.propose does, on any
 * day and past any cap: made by the core for an agent, its row marked with who
 * made it, its Grant and its two keys (propose.test.ts compares the two rows).
 * Its reference.
 */
export async function handIn(spec: ImportSpec = {}, n = 0, day = TODAY): Promise<string> {
  const made = ok(propose(TEST_CONFIG, importText(spec), [], NOTHING_USED, context(0xa9e00 + n, "propose")));
  await DB.prepare("INSERT INTO proposals (reference, stored, security_change, duplicates, state, day, made_by, grant_id, title_key, learned_key) VALUES (?, ?, ?, '[]', 'open', ?, 'propose', ?, ?, ?)")
    .bind(made.reference, made.stored, made.security_change ? 1 : 0, day, AGENT_GRANT, made.title_key, made.learned_key)
    .run();
  return made.reference;
}

/** An agent's claims: the Owner's Subject with the Scopes of an Agent Grant that Repertoire has Tools for (`over` changes them). */
export function agentClaims(over: Partial<TestClaims> = {}): Partial<TestClaims> {
  return { subject: TEST_OWNER, scopes: ["repertoire:propose", "repertoire:read"], grant: AGENT_GRANT, ...over };
}

/** Every value of every row of every table, as one text: where a deleted text must not be. */
export async function everyRow(): Promise<string> {
  const { results } = await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'").all<{ name: string }>();
  const rows: unknown[] = [];
  for (const { name } of results) rows.push(name, (await DB.prepare(`SELECT * FROM "${name}"`).all()).results);
  return JSON.stringify(rows);
}

/** No Source label or site in use: what the config names is known without. */
const NO_LABELS = { used: [], public: [], used_sites: [], public_sites: [] };

/** A Lesson made through the binding (propose, approval, publish), stored with storeRecord: its id and stored Record. */
export async function lesson(spec: LessonSpec): Promise<{ id: string; record: string }> {
  const linked = (spec.supersedes ?? []).map((s) => s.record);
  const proposal = JSON.stringify({
    title: spec.title ?? `Lesson ${spec.n}`,
    what_happened: "The local gate took 40 minutes.",
    what_we_learned: spec.learned ?? "Record a baseline first.",
    applies_when: "when a check is about to be removed",
    themes: spec.themes ?? ["ci"],
    basis: "measured",
    evidence: (spec.links ?? []).map((link) => ({ link })),
    source_label: spec.label ?? "Example project",
    happened: "2026-12",
    supersedes: (spec.supersedes ?? []).map((s) => ({ id: s.id, kind: "replaces" })),
    review_note: "Worth a look.",
  });
  const config = configNaming(spec.label ?? "Example project", spec.links);
  const proposed = ok(propose(config, proposal, linked, NOTHING_USED, context(spec.n)));
  const approved = ok(approval(config, proposed.stored, spec.audience, linked, NO_LABELS, ENVIRONMENT));
  const published = ok(publish(config, proposed.stored, spec.audience, { hash: approved.hash, security: approved.security_change, source: false, sites: [] }, linked, NO_LABELS, context(spec.n)));
  await put(published.stored_record);
  return { id: published.id, record: published.stored_record };
}

/** Withdraws a stored Lesson: its tombstone stored in place of the Record. */
export async function withdrawn(l: { id: string; record: string }): Promise<{ id: string; record: string }> {
  const t = ok(withdraw(l.record, "mistaken", TODAY, ENVIRONMENT));
  await put(t.stored_record);
  return { id: l.id, record: t.stored_record };
}

/** Stores one Record exactly as given, with the core's index row. */
export async function put(record: string): Promise<void> {
  await store.storeRecord(record, ok(indexRow(record, ENVIRONMENT)));
}

/** A Lesson id nobody stored. */
export const MISSING_ID = "L-00000000zz";

/** A request _meta declaring form elicitation, as Claude Code sends it (CTR-0010's HUMAN check). */
export const FORM_META = JSON.stringify({ "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {}, url: {} } } });

/** What a call carries besides its arguments (CTR-0010): _meta, requestState, inputResponses, as text. */
export type CallExtra = { readonly meta?: string | null; readonly requestState?: unknown; readonly inputResponses?: string | null };

/** A Tool result, an input-required one included. */
export type AnyResult = ToolResult | { kind: "input_required"; request_state: string; requests: Record<string, { message: string; fields: Record<string, { type: string; default?: unknown }>; required?: string[] }> };

/** Calls a curation Tool as the Owner (or `claims`) with the call's extra input, over the real binding. */
export async function curateWith(tool: string, args: unknown, extra: CallExtra, claims: Partial<TestClaims> = {}): Promise<AnyResult> {
  const rpc = motif as unknown as { call(...a: unknown[]): Promise<string> };
  const sent = received(tool, JSON.stringify(args), extra.meta ?? null, extra.requestState ?? null, extra.inputResponses ?? null);
  const signed = await sign(repertoireClaims(curateClaims(claims)), sent);
  return JSON.parse(await rpc.call(signed, sent.tool, sent.argsJson, sent.metaJson, sent.requestState, sent.inputResponsesJson)) as AnyResult;
}

/** The Approval requests stored now. */
export async function approvalRequests(): Promise<{ handle: string; subject: string; grant_id: string; tool: string; expires: number; used: number }[]> {
  const { results } = await DB.prepare("SELECT handle, subject, grant_id, tool, expires, used FROM approval_requests ORDER BY handle LIMIT 500").all<{
    handle: string;
    subject: string;
    grant_id: string;
    tool: string;
    expires: number;
    used: number;
  }>();
  return results;
}
