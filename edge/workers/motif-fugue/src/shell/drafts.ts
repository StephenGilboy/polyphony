// The Owner's draft Tools' flows (FUG-0004 PR 2): what each reads and
// writes, in what order, and which package call judges it. No rule lives
// here: the draft check, the diff and the Owner check are fugue-core's, and
// every answer is built by domain/owner.ts. The flows are reached only after
// Counterpoint granted the Tool's Scope and the core named the claims'
// Subject the Owner; `diffOf` also serves a page's call (shared-draft.ts).
import { type CheckedDraft, type DraftPage, type PostDiff, type Result, checkDraft, postDiff } from "@polyphony/fugue";
import { ENDED_SWEEP } from "../domain/asking.ts";
import { type DraftLink, LINKS_PER_DRAFT, LINK_SECS, draftUrl, newSecret } from "../domain/draft-link.ts";
import {
  type Against,
  type OwnerAnswer,
  discardedAnswer,
  draftAnswer,
  draftsAnswer,
  linkAnswer,
  linksOffAnswer,
  notFoundAnswer,
  refusedDraftAnswer,
  showDraftAnswer,
  unavailableAnswer,
} from "../domain/owner.ts";
import { willBeDiscoverable } from "../domain/publishing.ts";
import { reasonOf } from "../domain/tools.ts";
import { sha256 } from "./asking.ts";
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
 * worse than none. `discoverable` comes from the same read of the index, so
 * it is null only without one (FUG-0017).
 */
export async function diffOf(ctx: ToolContext, draft: CheckedDraft): Promise<{ diff: PostDiff | null; reason: string | null; discoverable: boolean | null }> {
  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable" || index.kind === "refused") return { diff: null, reason: index.reason, discoverable: null };
  const args = [draft.text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config] as const;
  if (index.kind === "none") return { ...settled(postDiff(undefined, "", ...args)), discoverable: true };
  const discoverable = willBeDiscoverable(index.index.index, draft.slug);
  const version = index.index.index.posts.find((p) => p.slug === draft.slug)?.version;
  let served = "";
  if (version !== undefined) {
    const text = await ctx.store.postText(version);
    if (text === undefined) return { diff: null, reason: "version-missing", discoverable };
    served = text;
  }
  return { ...settled(postDiff(index.index, served, ...args)), discoverable };
}

function settled(r: Result<PostDiff>): { diff: PostDiff | null; reason: string | null } {
  return r.ok ? { diff: r.value, reason: null } : { diff: null, reason: `served:${reasonOf(r.error)}` };
}

/** fugue.draft_post: the core checks the document; only then is its canonical text stored. A refusal stores nothing. */
export async function draftPost(ctx: ToolContext, text: string): Promise<OwnerAnswer> {
  const checked = checkDraft(text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!checked.ok) return refusedDraftAnswer(checked.error);
  await ctx.store.putDraft(checked.value.slug, checked.value.text, checked.value.version, ctx.now);
  return storedAnswer(ctx, checked.value, await diffOf(ctx, checked.value), "post");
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
  return showDraftAnswer(checked.value, await diffOf(ctx, checked.value));
}

/**
 * `slug`'s stored draft with its draft code, all from one read. An older
 * draft without a code gets one first; one that can't be given fails the
 * call, so a question never leaves its line out in silence.
 */
async function withCode(ctx: ToolContext, slug: string, w: Writing): Promise<{ readonly text: string; readonly version: string; readonly code: string } | undefined> {
  let draft = await ctx.store.codedDraft(slug, w);
  if (draft?.code === null) {
    await ctx.store.giveCode(slug, draft.version, ctx.now, w);
    draft = await ctx.store.codedDraft(slug, w);
  }
  if (draft === undefined) return undefined;
  const { text, version, code } = draft;
  if (code === null) throw new Error("the draft changed while its code was given");
  return { text, version, code };
}

/** `slug`'s stored draft to publish, and where the Owner reads it (FUG-0019): the site's origin and the draft code, read with the text. */
export async function draftToPublish(ctx: ToolContext, slug: string, w: Writing): Promise<{ readonly text: string; readonly page: DraftPage | undefined } | undefined> {
  if (ctx.siteOrigin === undefined) {
    const text = await ctx.store.draft(slug, w);
    return text === undefined ? undefined : { text, page: undefined };
  }
  const draft = await withCode(ctx, slug, w);
  return draft && { text: draft.text, page: { origin: ctx.siteOrigin, code: draft.code } };
}

/**
 * Makes a link to `slug`'s stored draft and says which version it opens;
 * undefined without a draft, or when it isn't `only` any more. The secret is
 * only in the answer.
 */
async function linkTo(ctx: ToolContext, origin: string, slug: string, w: Writing, only?: string): Promise<{ readonly version: string; readonly link: DraftLink } | undefined> {
  const draft = await withCode(ctx, slug, w);
  if (draft === undefined || (only !== undefined && draft.version !== only)) return undefined;
  const secret = newSecret(() => crypto.getRandomValues(new Uint8Array(32)));
  const ends = ctx.now + LINK_SECS;
  const row = { secret_sha256: await sha256(secret), kind: w, slug, version: draft.version, code: draft.code, ends };
  await ctx.store.addLink(row, ctx.now, LINKS_PER_DRAFT, ENDED_SWEEP);
  return { version: draft.version, link: { url: draftUrl(origin, secret), ends } };
}

/**
 * The answer to a call that just stored `draft`, with a link to it: none
 * where drafts can't be read, or when another draft has taken its place
 * since. A link that can't be made leaves the answer without one (the log
 * says so): the draft is stored, and the agent must not think otherwise.
 */
export async function storedAnswer(ctx: ToolContext, draft: CheckedDraft, against: Against, w: Writing): Promise<OwnerAnswer> {
  if (ctx.siteOrigin === undefined) return draftAnswer(draft, against, undefined);
  try {
    return draftAnswer(draft, against, (await linkTo(ctx, ctx.siteOrigin, draft.slug, w, draft.version))?.link);
  } catch {
    return draftAnswer(draft, { ...against, reason: against.reason === null ? "link-failed" : `${against.reason}:link-failed` }, undefined);
  }
}

/** fugue.draft_link: a new link to the stored draft, with the version it opens. */
export async function draftLink(ctx: ToolContext, slug: string, w: Writing): Promise<OwnerAnswer> {
  if (ctx.siteOrigin === undefined) return linksOffAnswer();
  const made = await linkTo(ctx, ctx.siteOrigin, slug, w);
  return made === undefined ? notFoundAnswer() : linkAnswer(slug, made.version, made.link);
}

/** fugue.discard_draft: deletes the slug's draft; the published Post is untouched. */
export async function discardDraft(ctx: ToolContext, slug: string): Promise<OwnerAnswer> {
  return (await ctx.store.discardDraft(slug, ctx.now)) ? discardedAnswer() : notFoundAnswer();
}
