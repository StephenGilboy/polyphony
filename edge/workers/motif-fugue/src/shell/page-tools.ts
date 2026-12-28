// The Owner's Page Tools' flows (FUG-0014 PR 2b, D-383, D-393): what each
// reads and writes, in what order, and which package call judges it. No
// rule lives here: the Page draft check, the diff with its Slot changes,
// the next Page index and every Slot move are fugue-core's, and every
// answer is built by domain/owner.ts, domain/publishing.ts or
// domain/page-tools.ts. The same storage helpers as Posts, pointed at the Page
// tables, the Page index's key and its own floor.
//
// A publish or an unpublish follows shell/publishing.ts's seven steps:
//   1. import the signing key;
//   2. read the Page index once, verified against its floor, with its etag;
//   3. the core builds the next Page index (checking the stored bytes again),
//      and the Owner is asked (asking.ts, FUG-0018); a yes starts again at 1;
//   4. sign it, and verify the result with the verifying set and the floor;
//   5. (publish) store the version's text, always, under its hash;
//   6. swap the Page index in only if it is still the one read;
//   7. raise the floor, write history, drop the draft if it is still that version.
import {
  type CheckedDraft,
  type DraftPage,
  type IndexSigningKey,
  type NextPageIndex,
  type PageDiff,
  type PageIndex,
  type Result,
  type SlotWord,
  checkPageDraft,
  importIndexSigningKey,
  nextPageIndexQuestion,
  pageDiff,
  publishPageIndex,
  signNextPageIndex,
  unpublishPageIndex,
  unpublishPageQuestion,
  verifyPageIndex,
} from "@polyphony/fugue";
import { TOOL_PUBLISH_PAGE, TOOL_UNPUBLISH_PAGE } from "../domain/manifest.ts";
import {
  type OwnerAnswer,
  discardedAnswer,
  notFoundAnswer,
  refusedDraftAnswer,
  showDraftAnswer,
  unavailableAnswer,
} from "../domain/owner.ts";
import { pagePublishedAnswer, pageUnpublishedAnswer, pagesAnswer } from "../domain/page-tools.ts";
import { cannotPublish, nextRefusedAnswer, refusalAnswer, staleAnswer } from "../domain/publishing.ts";
import { reasonOf } from "../domain/tools.ts";
import { type Gate, asking } from "./asking.ts";
import { MAX_DRAFTS_LISTED, draftToPublish, storedAnswer } from "./drafts.ts";
import type { ToolContext } from "./reading.ts";
import type { OwnerIndexRead } from "./storage.ts";

type Read = Exclude<OwnerIndexRead<PageIndex>, { kind: "unavailable" }>;

function indexOf(read: Read): PageIndex | undefined {
  return read.kind === "ok" ? read.index : undefined;
}

function generationOf(read: Read): number {
  return read.kind === "ok" ? read.index.index.generation : 0;
}

/**
 * The diff of a checked Page draft against what the verified Page index
 * lists under its slug, with the Slot changes `slot` would make. An index
 * that can't be read, or a listed version whose text is missing or
 * changed: no diff, said so (`served_unavailable`).
 */
export async function pageDiffOf(ctx: ToolContext, draft: CheckedDraft, slot: SlotWord | undefined): Promise<{ diff: PageDiff | null; reason: string | null }> {
  const read = await ctx.store.ownerPageIndex(ctx.indexKeys, ctx.environment);
  if (read.kind === "unavailable") return { diff: null, reason: read.reason };
  const index = indexOf(read);
  const version = index?.index.pages.find((p) => p.slug === draft.slug)?.version;
  let served = "";
  if (version !== undefined) {
    const text = await ctx.store.pageText(version);
    if (text === undefined) return { diff: null, reason: "version-missing" };
    served = text;
  }
  const r: Result<PageDiff> = pageDiff(index, served, draft.text, slot, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  return r.ok ? { diff: r.value, reason: null } : { diff: null, reason: `served:${reasonOf(r.error)}` };
}

/** fugue.draft_page: the core checks the Page; only then is its canonical text stored. A refusal stores nothing. */
export async function draftPage(ctx: ToolContext, text: string): Promise<OwnerAnswer> {
  const checked = checkPageDraft(text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!checked.ok) return refusedDraftAnswer(checked.error);
  await ctx.store.putDraft(checked.value.slug, checked.value.text, checked.value.version, ctx.now, "page");
  const { diff, reason } = await pageDiffOf(ctx, checked.value, undefined);
  return storedAnswer(ctx, checked.value, diff, reason, "page");
}

/** fugue.show_page_draft: the stored Page draft checked again, with its diff and the Slot changes `slot` would make; a row the core refuses is never echoed. */
export async function showPageDraft(ctx: ToolContext, slug: string, slot: SlotWord | undefined): Promise<OwnerAnswer> {
  const text = await ctx.store.draft(slug, "page");
  if (text === undefined) return notFoundAnswer();
  const checked = checkPageDraft(text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!checked.ok) return unavailableAnswer(`draft:${reasonOf(checked.error)}`);
  if (checked.value.slug !== slug || checked.value.text !== text) return unavailableAnswer("draft-not-canonical");
  const { diff, reason } = await pageDiffOf(ctx, checked.value, slot);
  return showDraftAnswer(checked.value, diff, reason);
}

/** fugue.discard_page_draft: deletes the slug's Page draft; the published Page is untouched. */
export async function discardPageDraft(ctx: ToolContext, slug: string): Promise<OwnerAnswer> {
  return (await ctx.store.discardDraft(slug, ctx.now, "page")) ? discardedAnswer() : notFoundAnswer();
}

type Ready = { readonly key: IndexSigningKey; readonly read: Read };

/** Steps 1 and 2. */
async function ready(ctx: ToolContext): Promise<Ready | OwnerAnswer> {
  const key = await importIndexSigningKey(ctx.signingKeyText, ctx.indexKeys);
  if (!key.ok) return cannotPublish(`signing-key:${reasonOf(key.error)}`);
  const read = await ctx.store.ownerPageIndex(ctx.indexKeys, ctx.environment);
  if (read.kind === "unavailable") return cannotPublish(read.reason);
  return { key: key.value, read };
}

/** Steps 4 and 6, and the floor: the new generation, or the answer that stops it. */
async function signAndSwap(ctx: ToolContext, r: Ready, next: NextPageIndex, before?: () => Promise<void>): Promise<number | OwnerAnswer> {
  const signed = await signNextPageIndex(next, r.key);
  if (!signed.ok) return cannotPublish(`sign:${reasonOf(signed.error)}`);
  const checked = await verifyPageIndex(signed.value, ctx.indexKeys, ctx.environment, r.read.floor);
  if (!checked.ok) return cannotPublish(`self-check:${reasonOf(checked.error)}`);
  if (before !== undefined) await before();
  const swapped = await ctx.store.swapIndex(signed.value, r.read.kind === "ok" ? r.read.etag : undefined, "page");
  if (!swapped) return staleAnswer(undefined);
  const generation = checked.value.index.generation;
  await ctx.store.raiseFloor(generation, "page");
  return generation;
}

/**
 * The bytes to publish as `version` of `slug`: the published version's own
 * stored text when the Owner names the version listed now (a Slot-only
 * change, where the draft is usually gone), else the slug's Page draft.
 * The core checks them again either way. Only a draft has a page to read
 * it on (`page`, FUG-0019).
 */
async function bytesFor(ctx: ToolContext, index: PageIndex | undefined, slug: string, version: string): Promise<{ readonly text: string; readonly page: DraftPage | undefined } | OwnerAnswer> {
  const listed = index?.index.pages.find((p) => p.slug === slug)?.version;
  if (listed !== version) return (await draftToPublish(ctx, slug, "page")) ?? refusalAnswer("not_found");
  const text = await ctx.store.pageText(version);
  return text === undefined ? cannotPublish("version-missing") : { text, page: undefined };
}

/** fugue.publish_page: asks the Owner, then publishes or moves the Slot on a yes. */
export async function publishPage(ctx: ToolContext, slug: string, version: string, replaces: number, slot: SlotWord | undefined): Promise<OwnerAnswer> {
  return asking(ctx, TOOL_PUBLISH_PAGE, slug, [version, replaces, slot ?? null], (gate) => publishing(ctx, gate, slug, version, replaces, slot));
}

async function publishing(ctx: ToolContext, gate: Gate, slug: string, version: string, replaces: number, slot: SlotWord | undefined): Promise<OwnerAnswer> {
  const r = await ready(ctx);
  if ("result" in r) return r;
  const from = await bytesFor(ctx, indexOf(r.read), slug, version);
  if ("result" in from) return from;
  const { text, page } = from;
  const next = publishPageIndex(indexOf(r.read), { slug, version, text, slot, replaces }, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!next.ok) return nextRefusedAnswer(next.error, generationOf(r.read));
  if (next.value.status.unchanged) return pagePublishedAnswer(slug, version, next.value.status);
  const stop = await gate(nextPageIndexQuestion(next.value, page, ctx.siteOrigin), generationOf(r.read));
  if (stop !== undefined) return stop;
  const done = await signAndSwap(ctx, r, next.value, () => ctx.store.putPage(version, text));
  if (typeof done !== "number") return done;
  await ctx.store.recordListed(slug, version, ctx.now, done, "page");
  await ctx.store.dropDraftIf(slug, version, ctx.now, "page");
  return pagePublishedAnswer(slug, version, next.value.status);
}

/** fugue.unpublish_page: asks the Owner, then takes the Page down on a yes. */
export async function unpublishPage(ctx: ToolContext, slug: string, replaces: number): Promise<OwnerAnswer> {
  return asking(ctx, TOOL_UNPUBLISH_PAGE, slug, [replaces], (gate) => unpublishing(ctx, gate, slug, replaces));
}

async function unpublishing(ctx: ToolContext, gate: Gate, slug: string, replaces: number): Promise<OwnerAnswer> {
  const r = await ready(ctx);
  if ("result" in r) return r;
  const index = indexOf(r.read);
  if (index === undefined) return replaces === 0 ? refusalAnswer("not_listed") : staleAnswer(0);
  const next = unpublishPageIndex(index, slug, replaces, ctx.environment, ctx.now, ctx.config);
  if (!next.ok) return nextRefusedAnswer(next.error, generationOf(r.read));
  const version = index.index.pages.find((p) => p.slug === slug)?.version ?? "";
  const stop = await gate(unpublishPageQuestion(index, slug, await ctx.store.pageText(version), ctx.siteOrigin), generationOf(r.read));
  if (stop !== undefined) return stop;
  const done = await signAndSwap(ctx, r, next.value);
  return typeof done === "number" ? pageUnpublishedAnswer(slug, next.value.status) : done;
}

/** fugue.pages: the verified Page index's Pages and Slots, and the stored Page drafts. */
export async function pages(ctx: ToolContext): Promise<OwnerAnswer> {
  const read = await ctx.store.ownerPageIndex(ctx.indexKeys, ctx.environment);
  if (read.kind === "unavailable") return cannotPublish(read.reason);
  const rows = await ctx.store.drafts(MAX_DRAFTS_LISTED + 1, "page");
  return pagesAnswer(read.kind === "ok" ? read.index.index : undefined, rows.slice(0, MAX_DRAFTS_LISTED), rows.length > MAX_DRAFTS_LISTED, ctx.siteOrigin);
}
