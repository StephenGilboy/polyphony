// The Owner's publishing Tools' flows (FUG-0004 PR 3, D-376): what each
// reads and writes, in what order, and which package call judges it. No
// rule lives here: the next index, the stale-replaces refusal and the
// restored draft are fugue-core's, the signing key is checked against the
// verifying set by @polyphony/fugue before anything is signed, and every
// answer is built by domain/publishing.ts.
//
// A publish or an unpublish, in order:
//   1. import the signing key (a bad or missing one stops here; reading is untouched);
//   2. read the index once, verified against the floor, with its etag;
//   3. the core builds the next index (checking the stored draft again),
//      and the Owner is asked (asking.ts, FUG-0018); a yes starts again at 1;
//   4. sign it, and verify the result with the verifying set and the floor;
//   5. (publish) store the version's text, always, under its hash;
//   6. swap the index in only if it is still the one read;
//   7. raise the floor, write history, drop the draft if it is still that version.
// Nothing is written before step 5, and a swap that loses writes no index.
import {
  type CheckedDraft,
  type IndexSigningKey,
  type NextPostIndex,
  type PostIndex,
  type PushToFeed,
  type Result,
  importIndexSigningKey,
  nextIndexQuestion,
  publishIndex,
  restoreDraft,
  signNextIndex,
  unpublishIndex,
  unpublishQuestion,
  verifyPostIndex,
  withdrawQuestion,
} from "@polyphony/fugue";
import { TOOL_PUBLISH_POST, TOOL_UNPUBLISH_POST, TOOL_WITHDRAW_VERSION } from "../domain/manifest.ts";
import { type OwnerAnswer, notFoundAnswer, refusedDraftAnswer } from "../domain/owner.ts";
import {
  cannotPublish,
  nextRefusedAnswer,
  postsAnswer,
  publishedAnswer,
  refusalAnswer,
  staleAnswer,
  unpublishedAnswer,
  type VersionRow,
  versionsAnswer,
  withdrawnAnswer,
} from "../domain/publishing.ts";
import { reasonOf } from "../domain/tools.ts";
import { type Gate, asking } from "./asking.ts";
import { diffOf, draftToPublish, storedAnswer } from "./drafts.ts";
import type { ToolContext } from "./reading.ts";
import type { OwnerIndexRead } from "./storage.ts";

/** The most versions fugue.post_versions lists. Structural, not a limit on versions. */
export const MAX_VERSIONS_LISTED = 100;

type Ready = { readonly key: IndexSigningKey; readonly read: Exclude<OwnerIndexRead, { kind: "unavailable" }> };

/** Steps 1 and 2: the signing key and the index to build on, or why publishing can't go on. */
async function ready(ctx: ToolContext): Promise<Ready | OwnerAnswer> {
  const key = await importIndexSigningKey(ctx.signingKeyText, ctx.indexKeys);
  if (!key.ok) return cannotPublish(`signing-key:${reasonOf(key.error)}`);
  const read = await ctx.store.ownerIndex(ctx.indexKeys, ctx.environment);
  if (read.kind === "unavailable") return cannotPublish(read.reason);
  return { key: key.value, read };
}

function isAnswer(x: Ready | OwnerAnswer): x is OwnerAnswer {
  return "result" in x;
}

function indexOf(read: Ready["read"]): PostIndex | undefined {
  return read.kind === "ok" ? read.index : undefined;
}

function generationOf(read: Ready["read"]): number {
  return read.kind === "ok" ? read.index.index.generation : 0;
}

/** Steps 4 and 6: sign, check, swap. The new generation, or the answer that stops it. */
async function signAndSwap(ctx: ToolContext, r: Ready, next: NextPostIndex, before?: () => Promise<void>): Promise<number | OwnerAnswer> {
  const signed = await signNextIndex(next, r.key);
  if (!signed.ok) return cannotPublish(`sign:${reasonOf(signed.error)}`);
  const checked = await verifyPostIndex(signed.value, ctx.indexKeys, ctx.environment, r.read.floor);
  if (!checked.ok) return cannotPublish(`self-check:${reasonOf(checked.error)}`);
  if (before !== undefined) await before();
  const swapped = await ctx.store.swapIndex(signed.value, r.read.kind === "ok" ? r.read.etag : undefined);
  if (!swapped) return staleAnswer(undefined);
  const generation = checked.value.index.generation;
  await ctx.store.raiseFloor(generation);
  return generation;
}

/** fugue.publish_post: asks the Owner, then publishes on a yes. */
export async function publishPost(ctx: ToolContext, slug: string, version: string, replaces: number, push: PushToFeed): Promise<OwnerAnswer> {
  return asking(ctx, TOOL_PUBLISH_POST, slug, [version, replaces, push], (gate) => publishing(ctx, gate, slug, version, replaces, push));
}

async function publishing(ctx: ToolContext, gate: Gate, slug: string, version: string, replaces: number, push: PushToFeed): Promise<OwnerAnswer> {
  const r = await ready(ctx);
  if (isAnswer(r)) return r;
  const draft = await draftToPublish(ctx, slug, "post");
  if (draft === undefined) return refusalAnswer("not_found");
  const { text, page } = draft;
  const next = publishIndex(indexOf(r.read), { slug, version, text, push, replaces }, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!next.ok) return nextRefusedAnswer(next.error, generationOf(r.read));
  if (next.value.status.unchanged) return publishedAnswer(slug, version, next.value.status.generation, true);
  const stop = await gate(nextIndexQuestion(next.value, page), generationOf(r.read));
  if (stop !== undefined) return stop;
  const done = await signAndSwap(ctx, r, next.value, () => ctx.store.putPost(version, text));
  if (typeof done !== "number") return done;
  await ctx.store.recordListed(slug, version, ctx.now, done);
  await ctx.store.dropDraftIf(slug, version, ctx.now);
  return publishedAnswer(slug, version, done, false);
}

/** fugue.unpublish_post: asks the Owner, then takes the Post down on a yes. */
export async function unpublishPost(ctx: ToolContext, slug: string, replaces: number): Promise<OwnerAnswer> {
  return asking(ctx, TOOL_UNPUBLISH_POST, slug, [replaces], (gate) => unpublishing(ctx, gate, slug, replaces));
}

async function unpublishing(ctx: ToolContext, gate: Gate, slug: string, replaces: number): Promise<OwnerAnswer> {
  const r = await ready(ctx);
  if (isAnswer(r)) return r;
  const index = indexOf(r.read);
  if (index === undefined) return replaces === 0 ? refusalAnswer("not_listed") : staleAnswer(0);
  const next = unpublishIndex(index, slug, replaces, ctx.environment, ctx.now, ctx.config);
  if (!next.ok) return nextRefusedAnswer(next.error, generationOf(r.read));
  const version = listedVersion(index, slug) ?? "";
  const stop = await gate(unpublishQuestion(slug, version, await ctx.store.postText(version)), generationOf(r.read));
  if (stop !== undefined) return stop;
  const done = await signAndSwap(ctx, r, next.value);
  return typeof done === "number" ? unpublishedAnswer(slug, done) : done;
}

/** The verified index for the read-side Owner Tools, or why not. */
async function verified(ctx: ToolContext): Promise<{ index: PostIndex | undefined } | OwnerAnswer> {
  const read = await ctx.store.ownerIndex(ctx.indexKeys, ctx.environment);
  if (read.kind === "unavailable") return cannotPublish(read.reason);
  return { index: read.kind === "ok" ? read.index : undefined };
}

function listedVersion(index: PostIndex | undefined, slug: string): string | undefined {
  return index?.index.posts.find((p) => p.slug === slug)?.version;
}

/** fugue.restore_version: a stored version of the slug (listed now, or in its history) as a new draft. */
export async function restoreVersion(ctx: ToolContext, slug: string, version: string): Promise<OwnerAnswer> {
  const v = await verified(ctx);
  if ("result" in v) return v;
  const known = listedVersion(v.index, slug) === version || (await ctx.store.wasListed(slug, version));
  const text = known ? await ctx.store.postText(version) : undefined;
  if (text === undefined) return notFoundAnswer();
  const draft: Result<CheckedDraft> = restoreDraft(v.index, { slug, version, text }, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!draft.ok) return refusedDraftAnswer(draft.error);
  await ctx.store.putDraft(draft.value.slug, draft.value.text, draft.value.version, ctx.now);
  return storedAnswer(ctx, draft.value, await diffOf(ctx, draft.value), "post");
}

/**
 * fugue.post_versions: history newest first, the listed version marked from
 * the verified index. Read-only: if a crash lost the listed version's history
 * row, the answer shows it from the index (no published_at) and writes nothing.
 */
export async function postVersions(ctx: ToolContext, slug: string): Promise<OwnerAnswer> {
  const v = await verified(ctx);
  if ("result" in v) return v;
  const listed = listedVersion(v.index, slug);
  const rows: VersionRow[] = await ctx.store.history(slug, MAX_VERSIONS_LISTED);
  if (listed !== undefined && v.index !== undefined && !rows.some((row) => row.version === listed)) {
    rows.unshift({ version: listed, published_at: null, generation: v.index.index.generation });
  }
  return versionsAnswer(rows, listed);
}

/** fugue.posts: which Posts are published, and which are off the lists (FUG-0017). Read-only. */
export async function posts(ctx: ToolContext): Promise<OwnerAnswer> {
  const v = await verified(ctx);
  return "result" in v ? v : postsAnswer(v.index?.index);
}

/** fugue.withdraw_version: asks the Owner, then deletes a stored version that isn't listed on a yes. */
export async function withdrawVersion(ctx: ToolContext, slug: string, version: string): Promise<OwnerAnswer> {
  return asking(ctx, TOOL_WITHDRAW_VERSION, slug, [version], (gate) => withdrawing(ctx, gate, slug, version));
}

async function withdrawing(ctx: ToolContext, gate: Gate, slug: string, version: string): Promise<OwnerAnswer> {
  const v = await verified(ctx);
  if ("result" in v) return v;
  // Listed under any slug: history is unsigned, so its slug-version pair isn't trusted here.
  if (v.index?.index.posts.some((p) => p.version === version) === true) return refusalAnswer("listed");
  if (!(await ctx.store.wasListed(slug, version))) return refusalAnswer("not_found");
  // No `replaces` to name, so the question keeps the generation that was read.
  const stop = await gate(withdrawQuestion(slug, version, await ctx.store.postText(version)), v.index?.index.generation ?? 0);
  if (stop !== undefined) return stop;
  await ctx.store.withdraw(slug, version);
  return withdrawnAnswer();
}
