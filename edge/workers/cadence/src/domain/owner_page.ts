// The Owner page calls' rules (CAD-0014, D-429). Pure, and loads in plain
// Node: the cookie's and a reference's shape, which door takes which call, the
// arguments' size, how Fermata's answers are read, and what a page is told for
// each way a call can end. Which Tool, Scope and Grant a call has, and whether it
// writes, is Counterpoint's closed list; so is who the Owner is.
import type { CouldCall, OwnerPageCallFacts } from "@polyphony/counterpoint";
import { chatArgs } from "./chat.ts";
import { MAX_OWNER_PAGE_ANSWER_BYTES, MAX_OWNER_PAGE_ARGS_BYTES } from "./limits.ts";
import type { McpCallResult } from "./result.ts";

/** What the per-Grant limit counts Owner page calls on: one count for all of them, whoever sends the cookie. No Grant of Fermata's has this id. */
export const OWNER_PAGE_COUNT = "owner-page";

/**
 * Why a page has no answer to show. It may rely on this:
 * - `signed_out`: not signed in, or it couldn't be checked. From `confirm`,
 *   the list may be fixed by then, with no Confirmation opened for it;
 * - `refused`, `busy`, `disabled`, `offline`, `unavailable`, `slow`: nothing was changed
 *   by this call. Of two `finish` at once, one is `refused` while the other
 *   carries the list out;
 * - `not_done`: only from `finish`. Nothing was carried out, and the page asks
 *   the Owner to confirm again;
 * - `maybe_done`: a write was sent, and how it ended isn't known;
 * - `failed`: the Motif's answer can't be used, or a read broke. After a
 *   write it doesn't say that nothing changed: the Motif may have done it and
 *   then answered something unreadable, so the page tells the Owner to look.
 *
 * None of them says that a Confirmation is still unused: `finish` may have
 * used it up before any of them.
 */
export type OwnerPageRefusal = "signed_out" | "refused" | "busy" | "disabled" | "offline" | "unavailable" | "slow" | "not_done" | "maybe_done" | "failed";
type Refused = { readonly answer: OwnerPageRefusal };

/** What `call` and `finish` tell a page: the Motif's content, or why there is none. */
export type OwnerPageAnswer = { readonly answer: "ok"; readonly content: McpCallResult["content"] } | Refused;

/** What `confirm` tells a page: the Confirmation to send the Owner to, or that the Motif couldn't fix the list, with its reasons. */
export type OwnerPageConfirmAnswer =
  | { readonly answer: "ok"; readonly reference: string; readonly counts: Readonly<Record<string, number>> }
  | { readonly answer: "not_fixed"; readonly content: McpCallResult["content"] }
  | Refused;

/**
 * Whether this is the Owner session's cookie and nothing beside it,
 * `__Host-fermata-owner=<id>`: Fermata's own rule (isOwnerCookieAlone),
 * copied so that made-up text stops here. test/node/owner_cookie.test.ts
 * holds the two together.
 */
export function isOwnerCookie(v: unknown): v is string {
  return typeof v === "string" && /^__Host-fermata-owner=[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(v);
}

/** Whether this has a Confirmation's reference's shape: Fermata's own rule (isReference), copied for the same reason and held to it by the same test. */
export function isConfirmationReference(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
}

/** Whether `call` takes this call: every one of the list but those that open or carry out a Confirmation, which have doors of their own. */
export function isPlainCall(facts: OwnerPageCallFacts): boolean {
  return (facts.opens ?? null) === null && (facts.carries_out ?? null) === null;
}

const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength;

/** The arguments as an object, or null. Both what came and what will be sent fit: a number such as 1e20 grows when it is written again. */
export function ownerPageArgs(argsJson: unknown): Readonly<Record<string, unknown>> | null {
  const read = chatArgs(argsJson, MAX_OWNER_PAGE_ARGS_BYTES);
  return read.ok && bytesOf(JSON.stringify(read.args)) <= MAX_OWNER_PAGE_ARGS_BYTES ? read.args : null;
}

/** The Subject that Fermata says the session stands for, or null for its refusal and for any other answer. The Scopes in it are ignored: the list gives those. */
export function sessionSubject(answer: unknown): string | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { ok, subjectId } = answer as { ok?: unknown; subjectId?: unknown };
  return ok === true && typeof subjectId === "string" ? subjectId : null;
}

/** The reference of the Confirmation Fermata opened, or null for its refusal and for any other answer. */
export function openedReference(answer: unknown): string | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { ok, reference } = answer as { ok?: unknown; reference?: unknown };
  return ok === true && isConfirmationReference(reference) ? reference : null;
}

/**
 * What Fermata said to using a Confirmation as `kind`. `refused` is its own
 * plain refusal. `unknown` is anything else that isn't a used one of that
 * kind: it may be spent. A used one is handed to Counterpoint as it came.
 */
export function usedAs(kind: string, answer: unknown): { readonly used: object } | "refused" | "unknown" {
  if (typeof answer !== "object" || answer === null) return "unknown";
  const said = answer as { ok?: unknown; kind?: unknown };
  if (said.ok === false) return "refused";
  return said.ok === true && said.kind === kind ? { used: answer } : "unknown";
}

/** What a page is told when a call can't be made now. The page isn't shown to anyone in Lockdown, so that is no session. */
export const NOT_CALLABLE: Readonly<Record<Exclude<CouldCall, "yes">, OwnerPageRefusal>> = Object.freeze({
  locked_down: "signed_out",
  unavailable: "unavailable",
  disabled: "disabled",
  offline: "offline",
});

/** What a page is told when a call that was sent brought no answer. A write may have been done either way. */
export function noAnswer(writes: boolean, failure: "Timeout" | "Transport"): OwnerPageRefusal {
  if (writes) return "maybe_done";
  return failure === "Timeout" ? "slow" : "failed";
}

/** Whether a Motif's answer is small enough to read. */
export function answerFits(text: unknown): text is string {
  return typeof text === "string" && text.length <= MAX_OWNER_PAGE_ANSWER_BYTES && bytesOf(text) <= MAX_OWNER_PAGE_ANSWER_BYTES;
}
