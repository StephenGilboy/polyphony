// The three reading Tools' flows (FUG-0003): what each reads, in what
// order, and which package call judges it. No rule lives here: every
// decision is fugue-core's, and every answer is mapped by domain/tools.ts.
import {
  type CallSender,
  type FeedEntryWire,
  type FugueConfig,
  type FugueKeys,
  type IndexVerifyingKeys,
  type PageAddress,
  type PostIndex,
  type PostText,
  type SenderWire,
  feedAppend,
  latestEmpty,
  latestPage,
  latestQuery,
  limits,
  noteSearchRow,
  noteSearchSync,
  notFound,
  pageListing,
  postSearchText,
  publicPage,
  publicPost,
  searchBatch,
  searchPage,
  searchSync,
  searchWords,
} from "@polyphony/fugue";
import type { CallInput, Served } from "@polyphony/motif/domain";
import {
  type Counts,
  INTERNAL,
  type ToolOutcome,
  UNAVAILABLE,
  isStale,
  latestAnswer,
  notFoundAnswer,
  outcome,
  readAnswer,
  reasonOf,
  searchAnswer,
  wordsRefused,
} from "../domain/tools.ts";
import type { D1PreparedStatement, FugueStore, Queue } from "./storage.ts";

/** What every Tool gets: the time read once, the environment, the checked handles and the store. */
export type ToolContext = {
  readonly now: number;
  readonly environment: Served;
  readonly config: FugueConfig;
  readonly keys: FugueKeys;
  readonly indexKeys: IndexVerifyingKeys;
  readonly store: FugueStore;
  /** The run's own credential the draft check refuses (the Owner's Tools only; "" otherwise). */
  readonly ownCredential: string;
  /** The index signing key's private JWK text (the Owner's Tools only); publishing imports and checks it. */
  readonly signingKeyText?: string | undefined;
  /** Who made the call, from the verified claims only (the readers' Tools only, FUG-0005). */
  readonly sender?: { readonly wire: SenderWire; readonly called: CallSender } | undefined;
  /** Who asks to change something public, from the verified claims, and what came with the call (the Tools that ask the Owner first only, FUG-0018). */
  readonly asker?: { readonly subject: string; readonly grant: string; readonly input: CallInput } | undefined;
  /** The site's origin, where a draft's page is (FUG-0019) and a published Page's (FU-1076). None: nothing can be read there, and no question or answer gives an address. */
  readonly siteOrigin?: string | undefined;
  /** The moderation Queue (FUG-0005). */
  readonly queue: Queue;
};

function counts(over: Partial<Counts> = {}): Counts {
  return { items: 0, hits: 0, appended: 0, synced: 0, ...over };
}

/** Why the floor update after an accept failed, if it did: the index is still served, since it is at least the floor. */
function floorNote(index: { floorUpdateFailed: boolean }): string | null {
  return index.floorUpdateFailed ? "floor-update-failed" : null;
}

/**
 * A published Page served without a Panel, whose kind this Fugue no longer
 * has (FU-877): the read is an ordinary success, so only the log tells. The
 * word is fixed, never the kind or anything from the Page.
 */
function panelNote(read: ReturnType<typeof publicPage>): string | null {
  return read.ok && read.value.panelLeftOut ? "panel-left-out" : null;
}

/** The listed version of `slug` in `index`, if it lists it (only to know which R2 key to read; Rust re-checks it). */
export function listedVersion(index: PostIndex, slug: string): string | undefined {
  return index.index.posts.find((p) => p.slug === slug)?.version;
}

/** The stored texts of `slugs` the index lists, each read once. A text missing from storage is left out (the core decides what that means). */
async function postTexts(ctx: ToolContext, index: PostIndex, slugs: readonly string[]): Promise<PostText[]> {
  const out: PostText[] = [];
  for (const slug of new Set(slugs)) {
    const version = listedVersion(index, slug);
    if (version === undefined) continue;
    const text = await ctx.store.postText(version);
    if (text !== undefined) out.push({ slug, text });
  }
  return out;
}

// ------------------------------------------------------------------ read

export async function read(ctx: ToolContext, slug: string): Promise<ToolOutcome> {
  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable") return outcome(UNAVAILABLE, index.reason, counts());
  const missing = (reason: string) => {
    const a = notFoundAnswer(notFound(ctx.config), reason);
    return outcome(a.result, a.reason, counts());
  };
  if (index.kind === "none") return missing("index-missing");
  if (index.kind === "refused") return missing(index.reason);
  const version = listedVersion(index.index, slug);
  if (version === undefined) return missing("not-listed");
  const text = await ctx.store.postText(version);
  if (text === undefined) return missing("version-missing");
  const items = limits().items.public_post;
  const ceilings = { featured: items?.["answers.featured"] ?? 0, reactions: items?.["answers.reactions"] ?? 0, polls: items?.["answers.polls"] ?? 0 };
  const { overCeiling, ...answers } = await ctx.store.answers(slug, ceilings);
  // More grouped counts than the core can take: no Post, never a tally cut short.
  if (overCeiling) return outcome(INTERNAL, "tallies-over-ceiling", counts());
  const a = readAnswer(publicPost(index.index, slug, text, answers, ctx.config), notFound(ctx.config));
  return outcome(a.result, a.reason ?? floorNote(index), counts({ items: a.result.kind === "ok" ? 1 : 0 }));
}

// ------------------------------------------------------------------ page

/**
 * fugue.page (FUG-0014): the Page the signed Page index lists at `at`, by
 * slug or by Slot. A Page reaches a reader only through that index: no
 * index, a refused one, nothing listed there, a missing or changed text
 * all answer the one not-found answer, byte for byte the same.
 */
export async function readPage(ctx: ToolContext, at: PageAddress): Promise<ToolOutcome> {
  const index = await ctx.store.currentPageIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable") return outcome(UNAVAILABLE, index.reason, counts());
  const missing = (reason: string) => {
    const a = notFoundAnswer(notFound(ctx.config), reason);
    return outcome(a.result, a.reason, counts());
  };
  if (index.kind === "none") return missing("index-missing");
  if (index.kind === "refused") return missing(index.reason);
  const listed = pageListing(index.index, at);
  if (!listed.ok) return outcome(INTERNAL, reasonOf(listed.error), counts());
  if (listed.value === null) return missing("not-listed");
  const text = await ctx.store.pageText(listed.value.version);
  if (text === undefined) return missing("version-missing");
  const read = publicPage(index.index, at, text, ctx.config);
  const a = readAnswer(read.ok ? { ok: true, value: read.value.answer } : read, notFound(ctx.config));
  // A failed floor update goes first: it may not come again, and a lost Panel is there on every read.
  return outcome(a.result, a.reason ?? floorNote(index) ?? panelNote(read), counts({ items: a.result.kind === "ok" ? 1 : 0 }));
}

// ---------------------------------------------------------------- latest

/** Appends what the feed log lacks: pending Notes, and the index's Posts when no Notes are left over. Never fails the call. */
async function appendPending(ctx: ToolContext, index: PostIndex): Promise<number> {
  const limit = limits().items.feed_append?.notes ?? 0;
  const pending = await ctx.store.pendingNotes(limit);
  // More Notes pending than one batch: this call appends Notes only; the
  // index's Posts ride with the last batch, so seq and feed time never go back.
  const withIndex = pending.length < limit;
  const pairs = index.index.posts.map((p) => ({ slug: p.slug, feed_revision: p.feed_revision }));
  const logged = withIndex ? await ctx.store.logged(pairs) : [];
  const tail = await ctx.store.tail();
  const entries = feedAppend(withIndex ? index : undefined, logged, pending, [], tail, ctx.now);
  // A refusal (feed_tail_after_now above all) appends nothing; the read goes on.
  if (!entries.ok || entries.value.length === 0) return 0;
  return (await ctx.store.append(entries.value)) ? entries.value.length : 0;
}

/** One page: phase one, the fetch, the page's Post and Note texts, phase two. */
async function page(ctx: ToolContext, cursor: string | undefined, index: PostIndex) {
  const q = latestQuery(cursor, ctx.now, ctx.environment, ctx.keys, ctx.config);
  if (!q.ok) return q;
  const fetched: FeedEntryWire[] = await ctx.store.feed(q.value.range, q.value.limit + 1);
  const slugs = fetched.flatMap((e) => (e.item.kind === "post" ? [e.item.slug] : []));
  const noteIds = fetched.flatMap((e) => (e.item.kind === "note" ? [e.item.id] : []));
  const posts = await postTexts(ctx, index, slugs);
  const notes = await ctx.store.noteRows(noteIds);
  return latestPage(q.value.query, fetched, index, posts, notes);
}

export async function latest(ctx: ToolContext, cursor: string | undefined): Promise<ToolOutcome> {
  let index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  if (index.kind === "unavailable") return outcome(UNAVAILABLE, index.reason, counts());
  // Nothing ever published (FUG-0011): an empty blog, not a broken one.
  if (index.kind === "none") {
    const a = latestAnswer(latestEmpty(ctx.config));
    return outcome(a.result, a.reason, counts());
  }
  if (index.kind === "refused") return outcome(UNAVAILABLE, index.reason, counts());
  const appended = await appendPending(ctx, index.index);
  let p = await page(ctx, cursor, index.index);
  if (!p.ok && isStale(p.error)) {
    // Another isolate appended entries from a newer index: reload it and
    // retry phase two once; still stale is unavailable, with no cursor.
    index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
    if (index.kind !== "ok") return outcome(UNAVAILABLE, "stale-index", counts({ appended }));
    p = await page(ctx, cursor, index.index);
  }
  const a = latestAnswer(p);
  const items = p.ok ? p.value.body.items.length : 0;
  return outcome(a.result, a.reason ?? floorNote(index), counts({ items, appended }));
}

// ---------------------------------------------------------------- search

/** One bounded sync window for Posts (with an index) and for Notes, in one transaction. Never fails the call; gives how many rows changed. */
async function sync(ctx: ToolContext, index: PostIndex | undefined): Promise<number> {
  const batch = searchBatch(ctx.config);
  if (!batch.ok) return 0;
  const state = await ctx.store.syncState();
  const statements: D1PreparedStatement[] = [];
  let changed = 0;
  let postAfter: string | null | undefined = state.post_after;
  if (index !== undefined) {
    const stored = await ctx.store.storedPosts(state.post_after, batch.value);
    const s = searchSync(index, state.post_after, stored, ctx.config);
    if (s.ok) {
      for (const slug of s.value.remove) statements.push(...ctx.store.removeRows("post", slug));
      for (const slug of s.value.add) {
        const version = listedVersion(index, slug);
        const text = version === undefined ? undefined : await ctx.store.postText(version);
        const t = text === undefined ? undefined : postSearchText(index, slug, text);
        // A Post whose text is missing or changed isn't indexed.
        if (version !== undefined && t?.ok === true) statements.push(...ctx.store.addRows("post", slug, version, t.value));
      }
      changed += s.value.remove.length + s.value.add.length;
      postAfter = s.value.next_after;
    }
  }
  const notes = await ctx.store.noteStates(state.note_after, batch.value);
  const indexed = await ctx.store.indexedNotes(state.note_after, batch.value);
  const n = noteSearchSync(state.note_after, notes, indexed, ctx.config);
  let noteAfter: string | null | undefined = state.note_after;
  if (n.ok) {
    for (const id of n.value.remove) statements.push(...ctx.store.removeRows("note", id));
    for (const id of n.value.add) {
      const row = await ctx.store.noteBody(id);
      const t = row === undefined ? undefined : noteSearchRow(row.body, row.body_sha256, ctx.config);
      // A Note whose body doesn't hash to its stored hash, or that the core refuses, is never indexed.
      if (row !== undefined && t?.ok === true) statements.push(...ctx.store.addRows("note", id, row.body_sha256, t.value));
    }
    changed += n.value.remove.length + n.value.add.length;
    noteAfter = n.value.next_after;
  }
  statements.push(ctx.store.moveWindows(postAfter, noteAfter));
  return (await ctx.store.commit(statements)) ? changed : 0;
}

export async function search(ctx: ToolContext, words: string): Promise<ToolOutcome> {
  const match = searchWords(words);
  if (!match.ok) {
    const a = wordsRefused(match.error);
    return outcome(a.result, a.reason, counts());
  }
  const index = await ctx.store.currentIndex(ctx.indexKeys, ctx.environment);
  // D1 is what search reads: an unreadable floor is unavailable here too.
  if (index.kind === "unavailable") return outcome(UNAVAILABLE, index.reason, counts());
  // Without a valid index, only Note hits can come back.
  const served = index.kind === "ok" ? index.index : undefined;
  let synced = 0;
  try {
    synced = await sync(ctx, served);
  } catch {
    synced = 0;
  }
  const cap = limits().items.search_page?.hits ?? 0;
  const hits = await ctx.store.match(match.value, cap);
  const slugs = hits.flatMap((h) => (h.kind === "post" ? [h.key] : []));
  const posts = served === undefined ? [] : await postTexts(ctx, served, slugs);
  const notes = await ctx.store.noteRows(hits.flatMap((h) => (h.kind === "note" ? [h.key] : [])));
  const p = searchPage(hits, served, posts, notes, ctx.config);
  const a = searchAnswer(p);
  const items = p.ok ? p.value.body.items.length : 0;
  const reason = a.reason ?? (index.kind === "ok" ? floorNote(index) : index.kind === "refused" ? index.reason : null);
  return outcome(a.result, reason, counts({ items, hits: hits.length, synced }));
}

/** A storage failure mid-Tool: unavailable, never a partial answer. */
export function storageFailure(): ToolOutcome {
  return outcome(UNAVAILABLE, "storage", counts());
}
