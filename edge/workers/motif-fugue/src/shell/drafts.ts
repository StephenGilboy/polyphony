// The Owner's draft Tools' flows (FUG-0004 PR 2): what each reads and
// writes, in what order, and which package call judges it. No rule lives
// here: the draft check, the diff and the Owner check are fugue-core's, and
// every answer is built by domain/owner.ts. Reached only after Counterpoint
// granted the Tool's Scope and the core named the claims' Subject the Owner.
import { type CheckedDraft, type DraftPage, type PostDiff, type Result, checkDraft, postDiff } from "@polyphony/fugue";
import {
  type OwnerAnswer,
  discardedAnswer,
  draftAnswer,
  draftsAnswer,
  notFoundAnswer,
  refusedDraftAnswer,
  showDraftAnswer,
  unavailableAnswer,
} from "../domain/owner.ts";
import { reasonOf } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";
import type { Writing } from "./storage.ts";

/** The most drafts fugue.drafts lists; past it the answer says there are more. Structural, not a limit on drafts. */
export const MAX_DRAFTS_LISTED = 100;

/**
 * The diff of a checked draft against what the verified index lists under
 * its slug (the core checks the draft again inside). No index yet: against
 * nothing. An index that can't be served (unreadable floor, bad signature,
 * gone back), or a listed version whose text is missing or changed: no diff,
 * said so (`served_unavailable`), since a diff against the wrong thing is
 * worse than none.
 */
export async function diffOf(ctx: ToolContext, draft: CheckedDraft): Promise<{ diff: PostDiff | null; reason: string | null }> {
  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable" || index.kind === "refused") return { diff: null, reason: index.reason };
  const args = [draft.text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config] as const;
  if (index.kind === "none") return settled(postDiff(undefined, "", ...args));
  const version = index.index.index.posts.find((p) => p.slug === draft.slug)?.version;
  let served = "";
  if (version !== undefined) {
    const text = await ctx.store.postText(version);
    if (text === undefined) return { diff: null, reason: "version-missing" };
    served = text;
  }
  return settled(postDiff(index.index, served, ...args));
}

function settled(r: Result<PostDiff>): { diff: PostDiff | null; reason: string | null } {
  return r.ok ? { diff: r.value, reason: null } : { diff: null, reason: `served:${reasonOf(r.error)}` };
}

/** fugue.draft_post: the core checks the document; only then is its canonical text stored. A refusal stores nothing. */
export async function draftPost(ctx: ToolContext, text: string): Promise<OwnerAnswer> {
  const checked = checkDraft(text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!checked.ok) return refusedDraftAnswer(checked.error);
  await ctx.store.putDraft(checked.value.slug, checked.value.text, checked.value.version, ctx.now);
  const { diff, reason } = await diffOf(ctx, checked.value);
  return draftAnswer(checked.value, diff, reason);
}

/** fugue.drafts: the stored drafts, by slug, at most MAX_DRAFTS_LISTED. */
export async function drafts(ctx: ToolContext): Promise<OwnerAnswer> {
  const rows = await ctx.store.drafts(MAX_DRAFTS_LISTED + 1);
  return draftsAnswer(rows.slice(0, MAX_DRAFTS_LISTED), rows.length > MAX_DRAFTS_LISTED);
}

/** fugue.show_draft: the stored draft checked again by the core, with its diff; a row the core refuses is never echoed. */
export async function showDraft(ctx: ToolContext, slug: string): Promise<OwnerAnswer> {
  const text = await ctx.store.draft(slug);
  if (text === undefined) return notFoundAnswer();
  const checked = checkDraft(text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  // Planted, changed, under another slug, or refused by rules that moved.
  if (!checked.ok) return unavailableAnswer(`draft:${reasonOf(checked.error)}`);
  if (checked.value.slug !== slug || checked.value.text !== text) return unavailableAnswer("draft-not-canonical");
  const { diff, reason } = await diffOf(ctx, checked.value);
  return showDraftAnswer(checked.value, diff, reason);
}

/**
 * `slug`'s stored draft to publish, and where the Owner reads it (FUG-0019):
 * the site's origin and the draft code, read with the text. With an origin
 * there is always a code: one that can't be given fails the call, so a
 * question never leaves the line out in silence.
 */
export async function draftToPublish(ctx: ToolContext, slug: string, w: Writing): Promise<{ readonly text: string; readonly page: DraftPage | undefined } | undefined> {
  let draft = await ctx.store.codedDraft(slug, w);
  if (draft === undefined || ctx.siteOrigin === undefined) return draft && { text: draft.text, page: undefined };
  if (draft.code === null) {
    await ctx.store.giveCode(slug, draft.version, ctx.now, w);
    draft = await ctx.store.codedDraft(slug, w);
  }
  if (draft === undefined) return undefined;
  if (draft.code === null) throw new Error("the draft changed while its code was given");
  return { text: draft.text, page: { origin: ctx.siteOrigin, code: draft.code } };
}

/** fugue.discard_draft: deletes the slug's draft; the published Post is untouched. */
export async function discardDraft(ctx: ToolContext, slug: string): Promise<OwnerAnswer> {
  return (await ctx.store.discardDraft(slug, ctx.now)) ? discardedAnswer() : notFoundAnswer();
}
