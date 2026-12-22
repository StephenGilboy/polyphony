// What Cadence offers a Motif about the person's client (CAD-0012): the
// request's declared client capabilities, and whether a form may go back to
// it. Pure. Whether forms are declared is Counterpoint's rule
// (formElicitationDeclared, D-24); Cadence only picks what to read and
// fails closed.
import { formElicitationDeclared } from "@polyphony/counterpoint";

/** The _meta key holding a 2026-07-28 request's client capabilities. */
export const CAPABILITIES_KEY = "io.modelcontextprotocol/clientCapabilities";

/** The protocol revision whose results may ask for input (MCP 2026-07-28). Any other revision gets no forms. */
export const FORMS_REVISION = "2026-07-28";

/**
 * What a Motif call carries besides its arguments, in FU-838's order: the
 * request's _meta narrowed to the client capabilities, then on a retried
 * call its requestState and its inputResponses, each JSON text (the state
 * as the string it is) or null; and whether an input-required answer may
 * reach this client. Cadence gives the retry fields no trust: the Motif
 * judges them (Counterpoint's readRetry, its own state record).
 */
export type Offer = {
  readonly metaJson: string | null;
  readonly requestState: string | null;
  readonly inputResponsesJson: string | null;
  readonly formsAllowed: boolean;
};

/** Nothing about the client and no forms: a 2025-era request or the public chat, neither of which is ever shown a form, so neither can carry a retry. */
export const NO_FORMS: Offer = Object.freeze({ metaJson: null, requestState: null, inputResponsesJson: null, formsAllowed: false });

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * The offer for one tools/call: `params` is the request's params as Cadence
 * parsed them, `revision` the protocol revision the request is served on.
 * Only a 2026-07-28 request carrying the capabilities key gets them passed
 * on, and nothing else of its _meta (never the client's name, trace or
 * other keys). A capability check that errors (malformed, too large) means
 * no forms and no _meta. The retry fields of a 2026-07-28 request pass on
 * whatever its capabilities say: a client may declare forms on the first
 * call and not the retry, and the Motif is the one to judge that.
 */
export function elicitationOffer(params: unknown, revision: string | undefined): Offer {
  if (revision !== FORMS_REVISION || !isObject(params)) return NO_FORMS;
  const retry = retryInput(params);
  const meta = params["_meta"];
  if (!isObject(meta) || !Object.hasOwn(meta, CAPABILITIES_KEY)) return { ...NO_FORMS, ...retry };
  const narrowed = { [CAPABILITIES_KEY]: meta[CAPABILITIES_KEY] };
  const declared = formElicitationDeclared(narrowed);
  if (!declared.ok) return { ...NO_FORMS, ...retry };
  return { metaJson: JSON.stringify(narrowed), ...retry, formsAllowed: declared.value };
}

/**
 * A retried call's requestState and inputResponses, from Cadence's own parse
 * of the request, not the SDK's lifted copy (which drops entries it doesn't
 * recognise). The state passes only as the string it is (the SDK refuses
 * any other type before the handler runs); the responses are
 * re-serialised from the one parse, so a repeated key was settled by that
 * parse (last wins, the same value the SDK saw) and no reader downstream
 * can see a different one.
 */
export function retryInput(params: Record<string, unknown>): Pick<Offer, "requestState" | "inputResponsesJson"> {
  const state = params["requestState"];
  const responses = params["inputResponses"];
  return {
    requestState: typeof state === "string" ? state : null,
    inputResponsesJson: responses === undefined || responses === null ? null : JSON.stringify(responses),
  };
}
