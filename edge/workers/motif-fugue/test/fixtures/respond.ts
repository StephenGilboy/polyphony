// The readers' Tools' test world (FUG-0005): a Queue that records or fails,
// claims with fugue:respond, and a published Post with a Prompt and a Poll
// to answer. Workers pool only; never imported by src/.
import type { TestClaims } from "@polyphony/testkit/claims";
import { TEST_SUBJECT } from "@polyphony/testkit/claims";
import { CONFIG } from "./config.ts";
import { DB, PROMPT_AND_POLL, type ToolResult, fugueClaims, fugueWith, postText, publish } from "./world.ts";
import { logsOf, sign } from "../helpers.ts";

/** A Queue producer that records each body, or throws when `failing`. */
export class FakeQueue {
  readonly sent: unknown[] = [];
  constructor(private readonly failing = false) {}
  async send(body: unknown): Promise<void> {
    if (this.failing) throw new Error("queue unavailable");
    this.sent.push(body);
  }
}

/** The stored sender key of the testkit's Subject. */
export const SENDER_KEY = `v1:verified:${TEST_SUBJECT}`;
/** The configured chat Subject. */
export const CHAT_SUBJECT = CONFIG.readers.chat_subject;

/** Claims with fugue:read and fugue:respond, as a reader's Grant holds them. */
export function readerClaims(over: Partial<TestClaims> = {}): TestClaims {
  return fugueClaims({ scopes: ["fugue:read", "fugue:respond"], ...over });
}

/** Publishes `first-post` with a Prompt and a Poll. */
export async function publishAnswerable(): Promise<void> {
  await publish(1, [{ text: postText("first-post", 1, "Some plain words.", PROMPT_AND_POLL), slug: "first-post", revision: 1 }]);
}

/** A Response's arguments. */
export function response(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { post: "first-post", kind: "thought", text: "A useful thought about this.", feature_consent: true, ...over };
}

/** A FugueMotif whose moderation Queue is `queue`, plus any other bindings. */
export function readerFugue(queue: FakeQueue, over: Record<string, unknown> = {}) {
  return fugueWith({ MODERATION: queue, ...over });
}

/** Calls `tool` as a reader (or with `claims`). */
export async function asReader(m: { call(s: string, t: string, a: string): Promise<string> }, tool: string, args: unknown, claims: Partial<TestClaims> = {}): Promise<ToolResult> {
  return JSON.parse(await m.call(await sign(readerClaims(claims)), tool, typeof args === "string" ? args : JSON.stringify(args))) as ToolResult;
}

/** Calls as a reader and gives the one log line too. */
export async function asReaderLogged(m: { call(s: string, t: string, a: string): Promise<string> }, tool: string, args: unknown, claims: Partial<TestClaims> = {}) {
  const signed = await sign(readerClaims(claims));
  let r: ToolResult | undefined;
  const lines = await logsOf(async () => {
    r = JSON.parse(await m.call(signed, tool, JSON.stringify(args))) as ToolResult;
  });
  if (lines.length !== 1) throw new Error(`expected one log line, got ${lines.length}`);
  return { result: r as ToolResult, line: JSON.parse(lines[0] ?? "") as Record<string, unknown>, raw: lines[0] ?? "" };
}

export type ResponseRow = {
  id: string;
  post: string;
  sender_key: string;
  ip_key: string | null;
  row: string;
  disposition: string;
  featured: number;
  arrived: number;
  handled: number | null;
  queued_at: number | null;
  duplicate_key: string | null;
};

/** Every stored Response. */
export async function responses(): Promise<ResponseRow[]> {
  return (await DB.prepare("SELECT * FROM responses ORDER BY arrived, id").all<ResponseRow>()).results;
}
