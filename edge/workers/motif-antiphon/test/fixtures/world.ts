// Antiphon's test world (ANT-0003): the Motif over a real service binding,
// local D1, claims for antiphon:send, and the shipped sample Vocabulary.
import { publicChanges } from "@polyphony/antiphon";
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import type { TestClaims } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { antiphonManifest } from "../../src/domain/manifest.ts";
import { TEST_OWNER } from "./config.ts";
import { type MotifRpc, binding, claimsNow, logsOf, result, sign } from "../helpers.ts";

type Db = {
  prepare(sql: string): {
    bind(...v: unknown[]): { run(): Promise<unknown>; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }> };
    first<T>(): Promise<T | null>;
  };
};
const base = env as unknown as { DB: Db; TEST_SAMPLE_VOCABULARY: string };
export const DB = base.DB;
export const SAMPLE_VOCABULARY = base.TEST_SAMPLE_VOCABULARY;
export const TOOLS = antiphonManifest(CONTRACT_VERSION).tools.map((t) => t.name);
export const TABLES = ["vocabulary_forms", "vocabulary_versions", "messages", "message_tags", "triage", "corrections", "notifications", "senders", "blocked_sends", "counts", "limit_guard", "write_guard", "changes", "mark_changes"] as const;

export type ToolResult = ReturnType<typeof result>;

export function antiphonClaims(over: Partial<TestClaims> = {}): TestClaims {
  return claimsNow({ audience: "antiphon", scopes: ["antiphon:send"], ...over });
}

/** The Owner's claims, with every Scope Antiphon has. */
export const OWNER: Partial<TestClaims> = { subject: TEST_OWNER, scopes: ["antiphon:read_private", "antiphon:send", "antiphon:write"], grant: "owner-grant" };

/** Antiphon over a real service binding. */
export const motif: MotifRpc = binding("AntiphonMotif");

/** Calls `tool` with fresh antiphon:send claims (or `claims`) and `args` (a value, or text as given). */
export async function call(tool: string, args: unknown = {}, claims: Partial<TestClaims> = {}): Promise<ToolResult> {
  const text = typeof args === "string" ? args : JSON.stringify(args);
  return result(await motif.call(await sign(antiphonClaims(claims)), tool, text));
}

/** The same call, with the log lines it wrote. */
export async function callLogged(tool: string, args: unknown = {}): Promise<{ r: ToolResult; lines: string[] }> {
  let r: ToolResult | undefined;
  const lines = await logsOf(async () => {
    r = await call(tool, args);
  });
  return { r: r as ToolResult, lines };
}

/** The ok answer's JSON. */
export function body<T = Record<string, unknown>>(r: ToolResult): T {
  if (r.kind !== "ok") throw new Error(`not ok: ${r.code}`);
  return JSON.parse((r.content[0] as { text: string }).text) as T;
}

/** Empties every table, then sets the Vocabulary, with its forms, when given. */
export async function reset(vocabulary: string | null = SAMPLE_VOCABULARY): Promise<void> {
  for (const t of TABLES) await DB.prepare(`DELETE FROM ${t}`).bind().run();
  if (vocabulary === null) return;
  await DB.prepare("INSERT INTO vocabulary_versions (revision, body, set_minute, grant_id) VALUES (1, ?, 0, 'seed')").bind(vocabulary).run();
  const forms = publicChanges(null, vocabulary);
  for (const f of forms.ok ? forms.value.forms : []) await DB.prepare("INSERT INTO vocabulary_forms (category, form_revision, revision) VALUES (?, ?, 1)").bind(f.category, f.revision).run();
}

/** Rows in every table but the Vocabulary's own two, to show a call wrote nothing. */
export async function written(): Promise<number> {
  let n = 0;
  for (const t of TABLES.filter((t) => !t.startsWith("vocabulary_"))) n += (await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;
  return n;
}
