// Calls Repertoire's pipeline in-process with chosen bindings (REP-0003):
// the same handleCall the WorkerEntrypoint runs, over the pool's real local
// D1, so a test can change OWNER_SUBJECT_ID or the D1 binding.
import type { TestClaims } from "@polyphony/testkit/claims";
import { handleCall } from "@polyphony/motif";
import { env } from "cloudflare:workers";
import { type Env, definitionFor } from "../../src/shell/motif.ts";
import { received, result, sign } from "../helpers.ts";
import { type ToolResult, repertoireClaims } from "./world.ts";

/** The pool's env with these bindings in place; a key given as undefined removes it. Always a new object, so its configuration is built afresh. */
export function envWith(over: Record<string, unknown> = {}): Env {
  const out: Record<string, unknown> = { ...(env as unknown as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out as unknown as Env;
}

/** Calls `tool` in-process with fresh repertoire:read claims (or `claims`) under `e`. */
export async function direct(e: Env, tool: string, args: unknown, claims: Partial<TestClaims> = {}): Promise<ToolResult> {
  const text = typeof args === "string" ? args : JSON.stringify(args);
  const sent = received(tool, text);
  return result(await handleCall(definitionFor(e.REPERTOIRE_PROPOSE), e, await sign(repertoireClaims(claims), sent), sent));
}
