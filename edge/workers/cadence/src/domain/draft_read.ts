// The draft read's rules (FUG-0019, D-463). Pure: a secret's form, and which
// of Fugue's answers pass. Each has a closed form; anything else is a bad
// answer, so a page never shows part of one. What the document holds is
// Fugue's own check, and how it is drawn is Overture's.
import { MAX_PAGE_ANSWER_BYTES } from "./limits.ts";
import type { NotServed } from "./page_read.ts";

/** The Tool behind a draft link, and the one Scope its claims hold. */
export const SHARED_DRAFT_TOOL = "fugue.shared_draft";
export const PREVIEW_SCOPE = "fugue:preview";

/** A stored draft: its document, its draft code, and what publishing it would be (null when Fugue couldn't tell). */
export type ShownDraft = {
  readonly draft: "shown";
  readonly kind: "post" | "page";
  readonly slug: string;
  readonly code: string;
  readonly change: "new" | "revision" | "same" | null;
  readonly document: Readonly<Record<string, unknown>>;
};
/** `not_found`: every secret that opens nothing, whatever the reason. */
export type DraftAnswer = ShownDraft | { readonly draft: "changed" | "not_found" };

/** What readDraft answers. A failure of any kind, a limit included, is `unavailable`. */
export type DraftReadAnswer = NotServed | ({ readonly lockdown: "off" } & DraftAnswer);

/** Whether `text` has a secret's form, as Fugue makes one: 43 characters of base64url. */
export function isDraftSecret(text: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(text);
}

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasOnly = (v: Readonly<Record<string, unknown>>, names: readonly string[]): boolean => Object.keys(v).length === names.length && names.every((n) => Object.hasOwn(v, n));

const SLUG = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CHANGES: readonly unknown[] = ["new", "revision", "same", null];

function isDraftAnswer(v: unknown): v is DraftAnswer {
  if (!isObject(v)) return false;
  if (v["draft"] === "changed" || v["draft"] === "not_found") return hasOnly(v, ["draft"]);
  if (v["draft"] !== "shown" || !hasOnly(v, ["draft", "kind", "slug", "code", "change", "document"])) return false;
  const { kind, slug, code, change, document } = v;
  return (kind === "post" || kind === "page") && typeof slug === "string" && SLUG.test(slug) && typeof code === "string" && /^[0-9]{4}$/.test(code) && CHANGES.includes(change) && isObject(document);
}

/** Fugue's answer text as a draft answer, or why there is none (a fixed word, for the log). */
export function draftAnswerOf(text: unknown): DraftAnswer | "motif_error" | "bad_answer" {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > MAX_PAGE_ANSWER_BYTES) return "bad_answer";
  try {
    const result = JSON.parse(text) as unknown;
    if (!isObject(result)) return "bad_answer";
    if (result["kind"] === "err") return "motif_error";
    const content = result["content"];
    if (result["kind"] !== "ok" || !Array.isArray(content) || content.length !== 1) return "bad_answer";
    const [item] = content as unknown[];
    if (!isObject(item) || item["type"] !== "text" || typeof item["text"] !== "string") return "bad_answer";
    const answer = JSON.parse(item["text"]) as unknown;
    return isDraftAnswer(answer) ? answer : "bad_answer";
  } catch {
    return "bad_answer";
  }
}
