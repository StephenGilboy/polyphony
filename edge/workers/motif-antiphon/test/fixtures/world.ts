// Antiphon's test world (ANT-0003): the Motif over a real service binding,
// local D1, claims for antiphon:send, and the shipped sample Vocabulary.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import type { TestClaims } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { antiphonManifest } from "../../src/domain/manifest.ts";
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
export const TABLES = ["vocabulary", "messages", "triage", "notifications", "senders", "counts", "limit_guard"] as const;

export type ToolResult = ReturnType<typeof result>;

export function antiphonClaims(over: Partial<TestClaims> = {}): TestClaims {
  return claimsNow({ audience: "antiphon", scopes: ["antiphon:send"], ...over });
}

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

/** Empties every table, then sets the Vocabulary when given. */
export async function reset(vocabulary: string | null = SAMPLE_VOCABULARY): Promise<void> {
  for (const t of TABLES) await DB.prepare(`DELETE FROM ${t}`).bind().run();
  if (vocabulary !== null) await DB.prepare("INSERT INTO vocabulary (id, body, updated_at) VALUES (1, ?, 0)").bind(vocabulary).run();
}

/** Rows in every table but the Vocabulary's, to show a call wrote nothing. */
export async function written(): Promise<number> {
  let n = 0;
  for (const t of TABLES.filter((t) => t !== "vocabulary")) n += (await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;
  return n;
}
