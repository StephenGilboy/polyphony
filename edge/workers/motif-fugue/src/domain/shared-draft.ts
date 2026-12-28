// What a draft link opens (FUG-0019, D-463), pure: who may ask, the secret's
// form, whether a link is still its draft's, and the three answers.
import type { Post, SitePage } from "@polyphony/fugue";
import { type CallAnswer, refusedFor } from "@polyphony/motif/domain";
import type { OwnerAnswer } from "./owner.ts";
import { okAnswer } from "./tools.ts";

/**
 * The refusal of a call that isn't a page's, or null to go on. Counterpoint
 * already lets `fugue:preview` through only for the chat Subject on the
 * Grant `page`; this holds it here too, as the Owner check does for theirs.
 */
export function pageCallRefusal(caller: { readonly subject: string; readonly grant: string }): CallAnswer | null {
  return caller.subject === "chat" && caller.grant === "page" ? null : refusedFor("not-a-page");
}

/** Whether drafts can be read on the site (DRAFT_LINKS): exactly `open`, or they can't. */
export function draftLinksOpen(v: unknown): boolean {
  return v === "open";
}

/** Whether `text` has a secret's form: 43 characters of base64url. */
export function isLinkSecret(text: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(text);
}

/** Whether the stored draft is still the one the link was made for: its version and its draft code both. */
export function opens(link: { readonly version: string; readonly code: string }, draft: { readonly version: string; readonly code: string | null }): boolean {
  return draft.version === link.version && draft.code === link.code;
}

/** Every secret that opens nothing: wrong, ended or malformed. */
export function noLinkAnswer(): OwnerAnswer {
  return { result: okAnswer({ draft: "not_found" }), reason: "no-link" };
}

/** A live link whose draft was changed, published or deleted. */
export function changedAnswer(): OwnerAnswer {
  return { result: okAnswer({ draft: "changed" }), reason: "draft-changed" };
}

/** The draft: `document`, its text as the tree a page draws, its code, and what publishing it would be; `change` is null when that can't be told (`reason`, for the log). */
export function sharedDraftAnswer(kind: "post" | "page", document: Post | SitePage, code: string, change: "new" | "revision" | "same" | null, reason: string | null): OwnerAnswer {
  return { result: okAnswer({ draft: "shown", kind, slug: document.slug, code, change, document }), reason };
}
