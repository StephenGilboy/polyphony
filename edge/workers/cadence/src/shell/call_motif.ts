// One Motif call (CAD-0002; shared with PublicChat, OVT-0003): sign the
// claims Counterpoint already computed, call the Motif over its binding
// within the timeout with (claims, tool, arguments) and what the request
// offers about its client (CAD-0012: its narrowed _meta, and on a retried
// call its requestState and inputResponses, untouched), and map its
// answer. A signing failure, a timeout or a thrown call is the generic
// failure; only the log line says which. The caller also gets what the
// isolate breaker counts (CAD-0007): Timeout, Transport for a thrown call
// (a Motif's own throw and a transport failure can't be told apart, plan
// drift 7), null for any answer, and "not_called" when no call was made.
import { type CallFailure, type ScopeClaims, signClaims } from "@polyphony/counterpoint";
import { type McpFormResult, mapAnswer } from "../domain/elicitation/answer.ts";
import type { Offer } from "../domain/elicitation/offer.ts";
import { GENERIC_FAILURE, type McpCallResult } from "../domain/result.ts";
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
  offer: Offer,
  log: RequestLog,
  signer: Parameters<typeof signClaims>[1],
  timeoutMs: number,
): Promise<{ result: McpCallResult | McpFormResult; failure: CallFailure | null | "not_called" }> {
  const signed = await signClaims(prepared.claims, signer);
  if (!signed.ok) {
    log.outcome = "internal";
    log.reason = `sign:${signed.error.type}`;
    return { result: GENERIC_FAILURE, failure: "not_called" };
  }
  const rpc = env[binding] as MotifRpc;
  const argsJson = JSON.stringify(args ?? {});
  let text: string;
  try {
    text = await within(rpc.call(signed.value, prepared.name, argsJson, offer.metaJson, offer.requestState, offer.inputResponsesJson), timeoutMs, "motif call");
  } catch (e) {
    const timedOut = e instanceof Error && e.message === "motif call timed out";
    log.outcome = timedOut ? "motif_timeout" : "motif_error";
    log.reason = log.outcome;
    return { result: GENERIC_FAILURE, failure: timedOut ? "Timeout" : "Transport" };
  }
  // An input-required answer, shown or refused, is an answer: the breaker counts it like any other (failure null).
  const mapped = mapAnswer(text, offer.formsAllowed);
  log.outcome = mapped.outcome;
  log.reason = mapped.reason;
  return { result: mapped.result, failure: null };
}
