// One Motif call (CAD-0002; shared with PublicChat, OVT-0003). sendCall
// signs the claims Counterpoint already computed and calls the Motif over
// its binding within the timeout with (claims, tool, arguments) and what the
// request offers about its client (CAD-0012: its narrowed _meta, and on a
// retried call its requestState and inputResponses, untouched; a page read
// offers nothing); every door sends through it. callMotif maps its answer
// for a client. A signing failure, a timeout or a thrown call is the generic
// failure; only the log line says which. The caller also gets what the
// isolate breaker counts (CAD-0007): Timeout, Transport for a thrown call
// (a Motif's own throw and a transport failure can't be told apart, plan
// drift 7), null for any answer, and "not_called" when no call was made.
// A Tool that may write (CAD-0013, D-404) is different in two ways: its call
// is held to its end (held_write.ts) when the caller gives a hold, and its
// timeout tells the client the change may have gone through. The breaker
// still counts one timeout, when the wait ends; a late end counts nothing.
import { type CallFailure, type CounterpointError, type ScopeClaims, signClaims } from "@polyphony/counterpoint";
import { type McpFormResult, mapAnswer } from "../domain/elicitation/answer.ts";
import type { Offer } from "../domain/elicitation/offer.ts";
import { GENERIC_FAILURE, type McpCallResult, WRITE_TIMED_OUT } from "../domain/result.ts";
import { type Hold, type LateEnd, holdWrite } from "./held_write.ts";
import { type RequestLog, writeLateLine } from "./log.ts";
import type { MotifRpc } from "./motifs.ts";
import { TimedOut, within } from "./within.ts";

/** A call Counterpoint allowed: the Tool's name, its Motif and the claims to sign. */
export type PreparedCall = { readonly name: string; readonly motif: string; readonly claims: ScopeClaims };

/** What sending a call came to: the Motif's answer as it came, or why there is none. */
export type Sent =
  | { readonly got: "answer"; readonly text: string }
  | { readonly got: "failure"; readonly failure: CallFailure & ("Timeout" | "Transport") }
  | { readonly got: "not_signed"; readonly error: CounterpointError };

export async function sendCall(env: Record<string, unknown>, binding: string, prepared: PreparedCall, args: unknown, signer: Parameters<typeof signClaims>[1], timeoutMs: number, metaJson: string | null, requestState: string | null = null, inputResponsesJson: string | null = null, hold: Hold | null = null): Promise<Sent> {
  const signed = await signClaims(prepared.claims, signer);
  if (!signed.ok) return { got: "not_signed", error: signed.error };
  const rpc = env[binding] as MotifRpc;
  const argsJson = JSON.stringify(args ?? {});
  let stopWaiting: (timedOut: boolean) => void = () => undefined;
  let timedOut = false;
  try {
    // One call, waited for here and, for a write, held as well.
    const call = rpc.call(signed.value, prepared.name, argsJson, metaJson, requestState, inputResponsesJson);
    if (hold !== null) {
      const stoppedWaiting = new Promise<boolean>((resolve) => (stopWaiting = resolve));
      holdWrite(call, hold.holdMs ?? prepared.claims.expires_at * 1000 - Date.now(), stoppedWaiting, hold);
    }
    return { got: "answer", text: await within(call, timeoutMs, "motif call") };
  } catch (e) {
    timedOut = e instanceof TimedOut;
    return { got: "failure", failure: timedOut ? "Timeout" : "Transport" };
  } finally {
    stopWaiting(timedOut);
  }
}

/** How /mcp has a write held: its execution context, and a shorter hold in tests. */
export type HoldWith = Pick<Hold, "execution" | "holdMs">;

export async function callMotif(
  env: Record<string, unknown>,
  binding: string,
  prepared: PreparedCall,
  args: unknown,
  offer: Offer,
  log: RequestLog,
  signer: Parameters<typeof signClaims>[1],
  timeoutMs: number,
  /** Whether the Tool may write (Counterpoint's rule): what a timeout tells the client depends on this alone. */
  mayWrite: boolean,
  /** What to hold a write with, if the caller can. */
  holdWith: HoldWith | null,
): Promise<{ result: McpCallResult | McpFormResult; failure: CallFailure | null | "not_called" }> {
  const started = Date.now();
  const late = (end: LateEnd) => writeLateLine(env, log, end.ended === "answered" ? mapAnswer(end.text, offer.formsAllowed).outcome : end.ended, Date.now() - started);
  const hold = mayWrite && holdWith !== null ? { ...holdWith, late } : null;
  const sent = await sendCall(env, binding, prepared, args, signer, timeoutMs, offer.metaJson, offer.requestState, offer.inputResponsesJson, hold);
  if (sent.got === "not_signed") {
    log.outcome = "internal";
    log.reason = `sign:${sent.error.type}`;
    return { result: GENERIC_FAILURE, failure: "not_called" };
  }
  if (sent.got === "failure") {
    log.outcome = sent.failure === "Timeout" ? "motif_timeout" : "motif_error";
    log.reason = log.outcome;
    return { result: mayWrite && sent.failure === "Timeout" ? WRITE_TIMED_OUT : GENERIC_FAILURE, failure: sent.failure };
  }
  // An input-required answer, shown or refused, is an answer: the breaker counts it like any other (failure null).
  const mapped = mapAnswer(sent.text, offer.formsAllowed);
  log.outcome = mapped.outcome;
  log.reason = mapped.reason;
  return { result: mapped.result, failure: null };
}
