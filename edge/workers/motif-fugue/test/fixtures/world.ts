// The Worker's test world (FUG-0003): synthetic Posts and Notes, Post
// indexes signed with the test index key, and helpers that put them in the
// test's local R2 and D1, reset both, and call Fugue over a real binding or
// through a FugueMotif made with a chosen env (the class the binding
// reaches). Workers pool only; never imported by src/.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { TEST_KEY, type TestClaims, type TestKey } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { fugueManifest } from "../../src/domain/manifest.ts";
import { FugueMotif } from "../../src/index.ts";
import type { Env } from "../../src/shell/motif.ts";
import { type MotifRpc, binding, callAs, claimsNow, logsOf, received, sign } from "../helpers.ts";
import { INDEX_KEY } from "./config.ts";

export const base = env as unknown as Env & Record<string, unknown>;
export const DB = base.DB;
export const POSTS = base.POSTS as unknown as {
  put(key: string, value: string): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(): Promise<{ objects: { key: string }[] }>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
};

export const MANIFEST = fugueManifest(CONTRACT_VERSION);
export const TOOLS = MANIFEST.tools.map((t) => t.name);
/** The Owner's Page Tools (FUG-0014). */
export const PAGE_TOOLS = ["fugue.discard_page_draft", "fugue.draft_page", "fugue.pages", "fugue.publish_page", "fugue.show_page_draft", "fugue.unpublish_page"];
/** The three reading Tools (FUG-0003); the rest are the Owner's (FUG-0004). */
export const READ_TOOLS = ["fugue.latest", "fugue.search", "fugue.read"];

/** Claims for Fugue with `fugue:read`, issued now. */
export function fugueClaims(over: Partial<TestClaims> = {}): TestClaims {
  return claimsNow({ audience: "fugue", scopes: ["fugue:read"], ...over });
}

/** Fugue's claims signed for `tool` with `argsJson`. */
export async function signedClaims(tool: string, argsJson: string, over: Partial<TestClaims> = {}): Promise<string> {
  return sign(fugueClaims(over), received(tool, argsJson));
}

/** Fugue over a real service binding. */
export const motif: MotifRpc = binding("FugueMotif");

const ctx = { waitUntil() {} };

/** A FugueMotif with the test env, `over` applied (undefined deletes a key): a separate env object, so its own store and cache (another isolate). */
export function fugueWith(over: Partial<Record<keyof Env, unknown>> = {}): FugueMotif {
  const e: Record<string, unknown> = { ...base, POLYPHONY_ENVIRONMENT: "staging" };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete e[k];
    else e[k] = v;
  }
  return new FugueMotif(ctx, e as unknown as Env);
}

export type ToolResult = { kind: "ok"; content: { type: string; text: string }[] } | { kind: "err"; code: string; message: string };

/** Calls `tool` with `args` through `m`, with valid claims; the ToolResult. */
export async function call(m: { call(s: string, t: string, a: string): Promise<string> }, tool: string, args: unknown = {}): Promise<ToolResult> {
  return callAs(m, fugueClaims(), tool, JSON.stringify(args));
}

/** The JSON answer inside an ok ToolResult. */
export function body<T = Record<string, unknown>>(r: ToolResult): T {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return JSON.parse(r.content[0]?.text ?? "") as T;
}

/** Calls and gives the call's one log line, parsed. */
export async function callLogged(m: { call(s: string, t: string, a: string): Promise<string> }, tool: string, args: unknown = {}) {
  let r: ToolResult | undefined;
  const signed = await signedClaims(tool, JSON.stringify(args));
  const lines = await logsOf(async () => {
    r = JSON.parse(await m.call(signed, tool, JSON.stringify(args))) as ToolResult;
  });
  if (lines.length !== 1) throw new Error(`expected one log line, got ${lines.length}`);
  return { result: r as ToolResult, line: JSON.parse(lines[0] ?? "") as Record<string, unknown>, raw: lines[0] ?? "", signed };
}

// ------------------------------------------ the Confirmation question (FUG-0018)

/** A request _meta declaring that the client shows forms, as Claude Code sends it. */
export const FORM_META = JSON.stringify({ "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {}, url: {} } } });
/** What a client sends back when the person presses Submit on a form with no fields. */
export const YES = JSON.stringify({ confirm: { action: "accept", content: {} } });

/** What a call carries besides its arguments (CTR-0010). */
export type CallExtra = { readonly meta?: string | null; readonly requestState?: string | null; readonly inputResponses?: string | null };
export type Asked = { kind: "input_required"; request_state: string; requests: { confirm: { message: string; fields: Record<string, unknown> } } };
export type FullCaller = { call(...a: never[]): Promise<string> };

/** Calls `tool` with the call's extra input. */
export async function callWith(m: FullCaller, claims: TestClaims, tool: string, args: unknown, extra: CallExtra = {}): Promise<ToolResult | Asked> {
  const sent = received(tool, JSON.stringify(args), extra.meta ?? null, extra.requestState ?? null, extra.inputResponses ?? null);
  const rpc = m as unknown as { call(...a: unknown[]): Promise<string> };
  return JSON.parse(await rpc.call(await sign(claims, sent), sent.tool, sent.argsJson, sent.metaJson, sent.requestState, sent.inputResponsesJson)) as ToolResult | Asked;
}

/** Calls `tool` in a client that shows forms and, if the Owner is asked, answers yes. */
export async function confirmed(m: FullCaller, claims: TestClaims, tool: string, args: unknown): Promise<ToolResult> {
  const first = await callWith(m, claims, tool, args, { meta: FORM_META });
  if (first.kind !== "input_required") return first;
  const second = await callWith(m, claims, tool, args, { meta: FORM_META, requestState: first.request_state, inputResponses: YES });
  if (second.kind === "input_required") throw new Error("asked twice");
  return second;
}

// ------------------------------------------------------------- Posts

/** A Post document; `at` is its published and updated time (a listed entry's feed_at must be one of them). */
export function postText(slug: string, revision: number, words = "Some plain words.", extra: unknown[] = [], at = { published: "2027-01-01T10:00:00Z", updated: "2027-01-02T09:30:00Z" }): string {
  return JSON.stringify({
    slug,
    title: `About ${slug}`,
    summary: `A summary of ${slug}.`,
    tags: ["writing"],
    published: at.published,
    updated: at.updated,
    revision,
    blocks: [{ kind: "text", text: words }, ...extra],
  });
}

export const PROMPT_AND_POLL = [
  { kind: "prompt", id: "what_next", question: "What should the next post be about?" },
  {
    kind: "poll",
    id: "favourite",
    question: "Which part was most useful?",
    choices: [
      { id: "intro", label: "The introduction" },
      { id: "code", label: "The code" },
    ],
  },
];

/** The core's content hash: SHA-256, lowercase hex. */
export async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type Listed = { slug: string; version: string; revision: number; feed_revision: number; feed_at: string; discoverable?: false };

/** An index entry for `text`, listed under `slug`. */
export async function listed(text: string, slug: string, revision: number, feedRevision = revision, feedAt = "2027-01-02T09:30:00Z"): Promise<Listed> {
  return { slug, version: await sha256(text), revision, feed_revision: feedRevision, feed_at: feedAt };
}

export function indexJson(generation: number, posts: Listed[], unpublished: unknown[] = [], environment = "staging"): string {
  return JSON.stringify({ environment, generation, posts, unpublished });
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** `json` as a signed Post index, signed with `key` and labelled `kid`. */
export async function signIndex(json: string, key: TestKey = INDEX_KEY, kid: string = key.kid, tag = "fugue-post-index-v1"): Promise<string> {
  const input = `${tag}.${kid}.${b64url(new TextEncoder().encode(json))}`;
  const k = await crypto.subtle.importKey("jwk", key.jwk, "Ed25519", false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", k, new TextEncoder().encode(input)));
  return `${input}.${b64url(sig)}`;
}

/** The test claim-signing key, which is no index key. */
export const STRANGER = TEST_KEY;

/** Stores a Post version's text under its hash. */
export async function putPost(text: string): Promise<string> {
  const version = await sha256(text);
  await POSTS.put(`posts/${version}`, text);
  return version;
}

/** Stores `signed` as the current index. */
export async function putIndex(signed: string): Promise<void> {
  await POSTS.put("index/current", signed);
}

/** Stores the Posts and an index of them, signed, at `generation`; `off` marks one kept off the lists (FUG-0017). Gives the signed text. */
export async function publish(
  generation: number,
  posts: { text: string; slug: string; revision: number; feedRevision?: number; feedAt?: string; off?: boolean }[],
  unpublished: unknown[] = [],
  environment = "staging",
): Promise<string> {
  const entries: Listed[] = [];
  for (const p of posts) {
    await putPost(p.text);
    const entry = await listed(p.text, p.slug, p.revision, p.feedRevision ?? p.revision, p.feedAt);
    entries.push(p.off ? { ...entry, discoverable: false } : entry);
  }
  const signed = await signIndex(indexJson(generation, entries, unpublished, environment));
  await putIndex(signed);
  return signed;
}

// ------------------------------------------------------------- Notes

export function noteBody(words: string, published = "2027-01-03T08:00:00Z"): string {
  return JSON.stringify({ published, blocks: [{ kind: "text", text: words }] });
}

/** Seeds a `notes` row; `sha` overrides the stored hash (a damaged row). */
export async function seedNote(id: string, words: string, publishedAt: number, opts: { unpublishedAt?: number; sha?: string; body?: string } = {}): Promise<void> {
  const b = opts.body ?? noteBody(words);
  await DB.prepare("INSERT INTO notes (id, body, body_sha256, published_at, unpublished_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(id, b, opts.sha ?? (await sha256(b)), publishedAt, opts.unpublishedAt ?? null)
    .run();
}

// ------------------------------------------------ between two round trips

/** `DB`, with `between` run before its `at`-th round trip. */
export function interrupted(at: number, between: () => Promise<unknown>): { db: unknown; trips: () => number } {
  let trips = 0;
  const trip = async () => {
    if (trips++ === at) await between();
  };
  type Statement = ReturnType<typeof DB.prepare>;
  const real = new WeakMap<object, Statement>();
  const wrap = (s: Statement): object => {
    const o = {
      bind: (...v: unknown[]) => wrap(s.bind(...v)),
      first: async () => (await trip(), s.first()),
      all: async () => (await trip(), s.all()),
      run: async () => (await trip(), s.run()),
    };
    real.set(o, s);
    return o;
  };
  const db = {
    prepare: (sql: string) => wrap(DB.prepare(sql)),
    batch: async (list: object[]) => (await trip(), DB.batch(list.map((s) => real.get(s) as Statement))),
  };
  return { db, trips: () => trips };
}

// ------------------------------------------------------------- reset

const TABLES = ["notes", "feed_log", "search", "search_posts", "search_notes", "responses", "reactions", "votes", "muted_senders", "drop_counts", "duplicate_keys", "post_drafts", "post_history", "sends", "page_drafts", "page_history", "confirmations", "draft_codes", "draft_links"];

/** Empties D1 and R2, and puts back the two one-row tables' rows. */
export async function reset(): Promise<void> {
  await DB.batch([
    ...TABLES.map((t) => DB.prepare(`DELETE FROM ${t}`)),
    DB.prepare("DELETE FROM index_state"),
    DB.prepare("INSERT INTO index_state (id, generation) VALUES (1, 0)"),
    DB.prepare("DELETE FROM page_index_state"),
    DB.prepare("INSERT INTO page_index_state (id, generation) VALUES (1, 0)"),
    DB.prepare("DELETE FROM search_state"),
    DB.prepare("INSERT INTO search_state (id, post_after, note_after) VALUES (1, NULL, NULL)"),
  ]);
  const listed = await POSTS.list();
  if (listed.objects.length > 0) await POSTS.delete(listed.objects.map((o) => o.key));
}

/** The stored floor. */
export async function floor(): Promise<number | undefined> {
  const r = await DB.prepare("SELECT generation FROM index_state WHERE id = 1").first<{ generation: number }>();
  return r?.generation;
}

/** Rows in a table. */
export async function count(table: string, where = "1 = 1"): Promise<number> {
  const r = await DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Unix seconds now. */
export function now(): number {
  return Math.floor(Date.now() / 1000);
}
