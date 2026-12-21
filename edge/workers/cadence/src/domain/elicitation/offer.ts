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
 * What a Motif call carries besides its arguments (FU-838's order): the
 * request's _meta narrowed to the client capabilities, as JSON text, or
 * null; and whether an input-required answer may reach this client.
 */
export type Offer = { readonly metaJson: string | null; readonly formsAllowed: boolean };

/** No capabilities and no forms: a 2025-era request, the public chat, or a check that failed. */
export const NO_FORMS: Offer = Object.freeze({ metaJson: null, formsAllowed: false });

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * The offer for one tools/call: `params` is the request's params as Cadence
 * parsed them, `revision` the protocol revision the request is served on.
 * Only a 2026-07-28 request carrying the capabilities key gets them passed
 * on, and nothing else of its _meta (never the client's name, trace or
 * other keys). A capability check that errors (malformed, too large) means
 * no forms and no _meta.
 */
export function elicitationOffer(params: unknown, revision: string | undefined): Offer {
  if (revision !== FORMS_REVISION || !isObject(params)) return NO_FORMS;
  const meta = params["_meta"];
  if (!isObject(meta) || !Object.hasOwn(meta, CAPABILITIES_KEY)) return NO_FORMS;
  const narrowed = { [CAPABILITIES_KEY]: meta[CAPABILITIES_KEY] };
  const declared = formElicitationDeclared(narrowed);
  if (!declared.ok) return NO_FORMS;
  return { metaJson: JSON.stringify(narrowed), formsAllowed: declared.value };
}
