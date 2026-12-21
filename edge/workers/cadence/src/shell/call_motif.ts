// One Motif call (CAD-0002; shared with PublicChat, OVT-0003): sign the
// claims Counterpoint already computed, call the Motif over its binding
// within the timeout with (claims, tool, arguments) only, and map its
// answer. A signing failure, a timeout or a thrown call is the generic
// failure; only the log line says which.
import { type ScopeClaims, signClaims } from "@polyphony/counterpoint";
import { GENERIC_FAILURE, type McpCallResult, mapMotifAnswer } from "../domain/result.ts";
import type { RequestLog } from "./log.ts";
import type { MotifRpc } from "./motifs.ts";
import { within } from "./within.ts";

/** A call Counterpoint allowed: the Tool's name, its Motif and the claims to sign. */
export type PreparedCall = { readonly name: string; readonly motif: string; readonly claims: ScopeClaims };

export async function callMotif(
  env: Record<string, unknown>,
  binding: string,
  prepared: PreparedCall,
  args: unknown,
  log: RequestLog,
  signer: Parameters<typeof signClaims>[1],
  timeoutMs: number,
): Promise<McpCallResult> {
  const signed = await signClaims(prepared.claims, signer);
  if (!signed.ok) {
    log.outcome = "internal";
    log.reason = `sign:${signed.error.type}`;
    return GENERIC_FAILURE;
  }
  const rpc = env[binding] as MotifRpc;
  const argsJson = JSON.stringify(args ?? {});
  let text: string;
  try {
    text = await within(rpc.call(signed.value, prepared.name, argsJson), timeoutMs, "motif call");
  } catch (e) {
    const timedOut = e instanceof Error && e.message === "motif call timed out";
    log.outcome = timedOut ? "motif_timeout" : "motif_error";
    log.reason = log.outcome;
    return GENERIC_FAILURE;
  }
  const mapped = mapMotifAnswer(text);
  log.outcome = mapped.outcome;
  log.reason = mapped.reason;
  return mapped.result;
}
