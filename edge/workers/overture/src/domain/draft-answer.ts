// What Cadence's readDraft answered (FUG-0019, D-463), as the draft's page
// takes it, and the switch that opens the page. Pure. Cadence has checked the
// answer's form; what crosses a binding is only claimed to have its type, so
// it is checked again here. Anything unexpected is `unavailable`.
import { codeOf, fields, parsed } from "./compose/answer.ts";

/** Whether drafts can be read here (DRAFT_LINKS): exactly `open`, as Fugue reads it, or every path under /draft/ is an unknown one. */
export const draftLinksOpen = (v: unknown): boolean => v === "open";

export type Change = "new" | "revision" | "same" | null;

export interface ShownDraft {
  readonly draft: "shown";
  readonly kind: "post" | "page";
  readonly slug: string;
  readonly code: string;
  readonly change: Change;
  readonly document: unknown;
}

export type DraftAnswer = ShownDraft | { readonly draft: "changed" | "not_found" | "paused" } | { readonly draft: "unavailable"; /** Why, in a fixed word for the log. */ readonly reason: string };

const isChange = (v: unknown): v is Change => v === null || v === "new" || v === "revision" || v === "same";

export function checkDraftAnswer(bytes: unknown): DraftAnswer {
  const a = fields(parsed(bytes));
  if (a?.lockdown === "on") return { draft: "paused" };
  if (a?.lockdown === "unknown") return { draft: "unavailable", reason: "lockdown_unknown" };
  // Nothing of a draft shows unless this answer says that Lockdown is off.
  if (a?.problem !== undefined) return { draft: "unavailable", reason: codeOf(a.problem) };
  if (a?.lockdown !== "off") return { draft: "unavailable", reason: "bad_answer" };
  if (a.draft === "changed" || a.draft === "not_found") return { draft: a.draft };
  const { draft, kind, slug, code, change, document } = a;
  if (draft !== "shown" || (kind !== "post" && kind !== "page") || typeof slug !== "string" || typeof code !== "string" || !/^[0-9]{4}$/.test(code) || !isChange(change)) return { draft: "unavailable", reason: "bad_answer" };
  return { draft, kind, slug, code, change, document };
}
