// Calls Antiphon's pipeline in-process with chosen bindings (ANT-0003 PR 3):
// the same handleCall the WorkerEntrypoint runs, over the pool's real local
// D1, with a fake burst limiter (the BurstLimiter port: the shape of a Rate
// Limiting binding) and a Queue that records what it is sent or fails.
import type { TestClaims } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { antiphonDomain } from "../../src/shell/domain.ts";
import { type Env, handleCall } from "../../src/shell/motif.ts";
import { received, result, sign } from "../helpers.ts";
import { type ToolResult, antiphonClaims } from "./world.ts";

/** A fake Rate Limiting binding: allows a key until `burst` calls, then refuses it. */
export class FakeBurst {
  readonly keys: string[] = [];
  constructor(private readonly burst = Number.MAX_SAFE_INTEGER) {}
  async limit(options: { key: string }): Promise<{ success: boolean }> {
    this.keys.push(options.key);
    return { success: this.keys.filter((k) => k === options.key).length <= this.burst };
  }
}

/** A Queue producer that records each body, or throws when `failing`. */
export class FakeQueue {
  readonly sent: unknown[] = [];
  constructor(private readonly failing = false) {}
  async send(body: unknown): Promise<void> {
    if (this.failing) throw new Error("queue unavailable");
    this.sent.push(body);
  }
}

export type Bindings = { burst?: FakeBurst | undefined; queue?: FakeQueue; limits?: string | undefined; db?: unknown };

/** The pool's env with these bindings in place; `limits: undefined` or `burst: undefined` removes one. */
export function envWith(b: Bindings = {}): Env {
  const base = { ...(env as unknown as Record<string, unknown>) };
  const out: Record<string, unknown> = { ...base, SEND_BURST_LIMIT: new FakeBurst(), TRIAGE: new FakeQueue() };
  if ("burst" in b) out["SEND_BURST_LIMIT"] = b.burst;
  if (b.queue !== undefined) out["TRIAGE"] = b.queue;
  if ("limits" in b) out["ANTIPHON_SEND_LIMITS"] = b.limits;
  if (b.db !== undefined) out["DB"] = b.db;
  return out as unknown as Env;
}

/**
 * Calls `tool` in-process with fresh antiphon:send claims (or `claims`) under
 * `e`. What the call leaves for after its answer (`waitUntil`) has ended when
 * this returns, unless `later` is given: then it is put there, still running.
 */
export async function direct(e: Env, tool: string, args: unknown, claims: Partial<TestClaims> = {}, later?: Promise<unknown>[]): Promise<ToolResult> {
  const text = typeof args === "string" ? args : JSON.stringify(args);
  const waits = later ?? [];
  const sent = received(tool, text);
  const answer = await handleCall(antiphonDomain, e, await sign(antiphonClaims(claims), sent), sent, (work) => void waits.push(work));
  if (later === undefined) await Promise.all(waits);
  return result(answer);
}
