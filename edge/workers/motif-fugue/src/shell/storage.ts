// Fugue's storage (FUG-0003): R2 `POSTS` (`index/current`, the signed Post
// index, and `posts/<sha256>`, each Post version's text; FUG-0014's
// `pages/index/current`, the signed Page index, and `pages/<sha256>`, each
// Page version's text) and D1 `DB` (the
// tables in migrations/). Every query is parameterised and every read has
// a LIMIT. Nothing here decides what is published: every value read goes
// to fugue-core (through @polyphony/fugue), which checks it again.
//
// One FugueStore per env object, never a module-level variable, so a test
// can make two to stand for two isolates. It caches the accepted index
// handle by the exact text it was verified from; a cache hit is never
// served on its own: every call reads the floor and runs indexAtLeast.
import {
  type Environment,
  type FeedEntryWire,
  type IndexVerifyingKeys,
  type PageIndex,
  type PostIndex,
  type Result,
  indexAtLeast,
  pageIndexAtLeast,
  verifyPageIndex,
  verifyPostIndex,
} from "@polyphony/fugue";

/** The index as the Owner's Tools build on it: verified, with the stored object's etag for the swap. */
export type OwnerIndexRead<I = PostIndex> =
  | { readonly kind: "ok"; readonly index: I; readonly etag: string; readonly floor: number }
  | { readonly kind: "none"; readonly floor: number }
  | { readonly kind: "unavailable"; readonly reason: string };
import { INDEX_KEY, PAGE_INDEX_KEY, pageKey, postKey } from "../domain/storage-keys.ts";
import { CODE_REST_SECS, CODE_TRIES, draftCode } from "../domain/draft-code.ts";
import { reasonOf } from "../domain/tools.ts";

/** The most rows each of fugue.read's answer reads may hold (the package's `limits().items.public_post`). */
export type AnswerCeilings = { readonly featured: number; readonly reactions: number; readonly polls: number };

// The parts of workerd's D1 and R2 bindings Fugue uses, declared here
// rather than pulling in @cloudflare/workers-types.
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}
export interface R2Bucket {
  get(key: string): Promise<{ text(): Promise<string>; readonly etag: string } | null>;
  /** With `onlyIf`, null (and nothing stored) when the condition fails. */
  put(key: string, value: string, options?: { onlyIf?: { etagMatches: string } | Headers }): Promise<unknown>;
  delete(key: string): Promise<void>;
}

/** The part of a Queue producer binding Fugue uses (FUG-0005: the moderation Queue). */
export interface Queue {
  send(body: unknown): Promise<unknown>;
}

/** What one Confirmation question is bound to (FUG-0018): who asked, and for what. `args` is JSON. */
export type QuestionKey = { readonly subject: string; readonly grant: string; readonly tool: string; readonly slug: string; readonly args: string };
/** What the Owner was shown: the words' SHA-256 and the index generation that was read. */
export type QuestionRow = { readonly question: string; readonly generation: number };

/** What the Owner writes: a Post or a Page (FUG-0014). */
export type Writing = "post" | "page";

/** A draft link as stored (FUG-0019): the SHA-256 of its secret, the draft it opens, and when it ends. */
export type DraftLinkRow = {
  readonly secret_sha256: string;
  readonly kind: Writing;
  readonly slug: string;
  readonly version: string;
  readonly code: string;
  readonly ends: number;
};

/** Where each kind of writing lives. Fixed names only: nothing here comes from a caller. */
const STORES = {
  post: { index: INDEX_KEY, floor: "index_state", drafts: "post_drafts", history: "post_history" },
  page: { index: PAGE_INDEX_KEY, floor: "page_index_state", drafts: "page_drafts", history: "page_history" },
} as const;

/** The index as this call may serve it: the Post index, or with `I` the Page index (FUG-0014). */
export type IndexRead<I = PostIndex> =
  | { readonly kind: "ok"; readonly index: I; readonly floorUpdateFailed: boolean }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/** No stored index at `floor`: never published (floor 0), or lost (above it), which is unavailable. */
function missingAt(floor: number): IndexRead<never> {
  return floor === 0 ? { kind: "none" } : { kind: "unavailable", reason: "index-missing" };
}

type Cached<I> = { readonly text: string; readonly index: I };

/** How one kind of signed index is verified and floor-checked, for the cached read. */
type IndexKind<I> = {
  readonly w: Writing;
  readonly verify: (text: string, floor: number) => Promise<Result<I>>;
  readonly atLeast: (index: I, floor: number) => Result<null>;
  readonly generation: (index: I) => number;
};

export type NoteRowRead = { id: string; body: string; body_sha256: string; published: boolean };

/** A whole, non-negative number, as the floor must be. */
function isGeneration(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
}

export class FugueStore {
  readonly db: D1Database;
  readonly posts: R2Bucket;
  #cached: Cached<PostIndex> | undefined;
  #cachedPages: Cached<PageIndex> | undefined;

  /** A random draft code (FUG-0019). */
  readonly newCode: () => string;

  constructor(db: D1Database, posts: R2Bucket, newCode: () => string = randomCode) {
    this.db = db;
    this.posts = posts;
    this.newCode = newCode;
  }

  /** The stored signed index's text, or undefined if there is none. */
  async indexText(): Promise<string | undefined> {
    const o = await this.posts.get(INDEX_KEY);
    return o === null ? undefined : o.text();
  }

  /** A Post version's stored text, or undefined. */
  async postText(version: string): Promise<string | undefined> {
    const o = await this.posts.get(postKey(version));
    return o === null ? undefined : o.text();
  }

  /**
   * The floor: the highest index generation accepted anywhere, 0 for none
   * yet. Undefined, never "no floor", for a missing row, a D1 error or a
   * value that isn't a generation: the caller fails closed.
   */
  async floor(w: Writing = "post"): Promise<number | undefined> {
    try {
      const row = await this.db.prepare(`SELECT generation FROM ${STORES[w].floor} WHERE id = 1 LIMIT 1`).first<{ generation: unknown }>();
      return row !== null && isGeneration(row.generation) ? row.generation : undefined;
    } catch {
      return undefined;
    }
  }

  /** Raises the floor to `generation` (never lowers it). False if the write failed. */
  async raiseFloor(generation: number, w: Writing = "post"): Promise<boolean> {
    try {
      await this.db.prepare(`UPDATE ${STORES[w].floor} SET generation = max(generation, ?1) WHERE id = 1`).bind(generation).run();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The index this call may serve. R2 is read first and the floor second
   * (which narrows the race with a concurrent publish). A cached handle is
   * served only if indexAtLeast passes for this floor; on index_went_back it
   * is dropped and the stored text read and verified again, against the same
   * floor. A fresh accept raises the floor.
   */
  async currentIndex(keys: IndexVerifyingKeys, environment: Environment): Promise<IndexRead> {
    return this.#currentOf(
      {
        w: "post",
        verify: (text, floor) => verifyPostIndex(text, keys, environment, floor),
        atLeast: indexAtLeast,
        generation: (i) => i.index.generation,
      },
      () => this.#cached,
      (c) => {
        this.#cached = c;
      },
    );
  }

  /** The Page index this call may serve (fugue.page, FUG-0014): as currentIndex, under the Page index's own key, floor and cache. */
  async currentPageIndex(keys: IndexVerifyingKeys, environment: Environment): Promise<IndexRead<PageIndex>> {
    return this.#currentOf(
      {
        w: "page",
        verify: (text, floor) => verifyPageIndex(text, keys, environment, floor),
        atLeast: pageIndexAtLeast,
        generation: (i) => i.index.generation,
      },
      () => this.#cachedPages,
      (c) => {
        this.#cachedPages = c;
      },
    );
  }

  async #currentOf<I>(kind: IndexKind<I>, cache: () => Cached<I> | undefined, setCache: (c: Cached<I> | undefined) => void): Promise<IndexRead<I>> {
    const read = async (): Promise<string | undefined> => {
      const o = await this.posts.get(STORES[kind.w].index);
      return o === null ? undefined : o.text();
    };
    let text: string | undefined;
    try {
      text = await read();
    } catch {
      return { kind: "unavailable", reason: "storage" };
    }
    const floor = await this.floor(kind.w);
    if (floor === undefined) return { kind: "unavailable", reason: "floor-unavailable" };
    // "none" only before anything was published (floor 0, FUG-0011); a missing index above it was lost.
    if (text === undefined) return missingAt(floor);
    const cached = cache();
    if (cached !== undefined && cached.text === text) {
      if (kind.atLeast(cached.index, floor).ok) return { kind: "ok", index: cached.index, floorUpdateFailed: false };
      setCache(undefined);
      try {
        text = await read();
      } catch {
        return { kind: "unavailable", reason: "storage" };
      }
      if (text === undefined) return missingAt(floor);
    }
    const verified = await kind.verify(text, floor);
    if (!verified.ok) {
      if (cache()?.text === text) setCache(undefined);
      return { kind: "refused", reason: `index:${reasonOf(verified.error)}` };
    }
    setCache({ text, index: verified.value });
    const raised = await this.raiseFloor(kind.generation(verified.value), kind.w);
    return { kind: "ok", index: verified.value, floorUpdateFailed: !raised };
  }

  // ------------------------------------------------------------ fugue.read

  /**
   * The Reaction and Poll counts and the featured rows for the Post `slug`.
   * Each read takes at most one row more than its ceiling (from the
   * package's `limits().items.public_post`), so nothing is ever cut short:
   * more featured rows than the ceiling are refused by the package, and more
   * grouped counts than a ceiling give `overCeiling`, on which fugue.read
   * answers no Post.
   */
  async answers(slug: string, ceilings: AnswerCeilings): Promise<{
    polls: Record<string, { verified: Record<string, number>; web: Record<string, number> }>;
    reactions: { verified: Record<string, number>; web: Record<string, number> };
    featured: string[];
    overCeiling: boolean;
  }> {
    const [reactions, votes, featured] = await this.db.batch([
      this.db
        .prepare("SELECT verified, reaction, COUNT(*) AS n FROM reactions WHERE post = ?1 GROUP BY verified, reaction ORDER BY reaction LIMIT ?2")
        .bind(slug, ceilings.reactions + 1),
      this.db
        .prepare("SELECT poll, verified, choice, COUNT(*) AS n FROM votes WHERE post = ?1 GROUP BY poll, verified, choice ORDER BY poll, choice LIMIT ?2")
        .bind(slug, ceilings.polls + 1),
      this.db.prepare("SELECT row FROM responses WHERE post = ?1 AND featured = 1 ORDER BY arrived, id LIMIT ?2").bind(slug, ceilings.featured + 1),
    ]);
    const tally = () => ({ verified: {} as Record<string, number>, web: {} as Record<string, number> });
    const reactionRows = rowsOf<{ verified: number; reaction: string; n: number }>(reactions);
    const voteRows = rowsOf<{ poll: string; verified: number; choice: string; n: number }>(votes);
    const overCeiling = reactionRows.length > ceilings.reactions || voteRows.length > ceilings.polls;
    const out = { polls: {} as Record<string, ReturnType<typeof tally>>, reactions: tally(), featured: [] as string[], overCeiling };
    for (const r of reactionRows) {
      out.reactions[r.verified === 1 ? "verified" : "web"][r.reaction] = r.n;
    }
    for (const r of voteRows) {
      const poll = (out.polls[r.poll] ??= tally());
      poll[r.verified === 1 ? "verified" : "web"][r.choice] = r.n;
    }
    out.featured = rowsOf<{ row: string }>(featured).map((r) => r.row);
    return out;
  }

  // ---------------------------------------------------------- fugue.latest

  /** Published Notes not yet in the feed log, oldest first, at most `limit`. */
  async pendingNotes(limit: number): Promise<{ id: string; at: number }[]> {
    const r = await this.db
      .prepare(
        "SELECT id, published_at AS at FROM notes WHERE unpublished_at IS NULL AND NOT EXISTS (SELECT 1 FROM feed_log f WHERE f.kind = 'note' AND f.item_id = notes.id) ORDER BY published_at, id LIMIT ?1",
      )
      .bind(limit)
      .all<{ id: string; at: number }>();
    return r.results;
  }

  /** The pairs the feed log already holds among `pairs` (the index's own Posts at their listed feed revisions). */
  async logged(pairs: readonly { slug: string; feed_revision: number }[]): Promise<{ slug: string; feed_revision: number }[]> {
    if (pairs.length === 0) return [];
    const r = await this.db
      .prepare(
        "SELECT slug, feed_revision FROM feed_log WHERE kind = 'post' AND (slug, feed_revision) IN (SELECT json_extract(value, '$.slug'), json_extract(value, '$.feed_revision') FROM json_each(?1)) ORDER BY seq LIMIT ?2",
      )
      .bind(JSON.stringify(pairs), pairs.length)
      .all<{ slug: string; feed_revision: number }>();
    return r.results;
  }

  /** The feed log's last entry, or undefined. */
  async tail(): Promise<{ seq: number; feed_time: number } | undefined> {
    const r = await this.db.prepare("SELECT seq, feed_time FROM feed_log ORDER BY seq DESC LIMIT 1").first<{ seq: number; feed_time: number }>();
    return r ?? undefined;
  }

  /**
   * Appends `entries` in one batch. False if it failed, as it does when
   * another isolate appended first (the seq and unique indexes conflict):
   * the whole batch is dropped and the caller reads on.
   */
  async append(entries: readonly FeedEntryWire[]): Promise<boolean> {
    if (entries.length === 0) return true;
    const insert = "INSERT INTO feed_log (seq, feed_time, kind, slug, feed_revision, generation, item_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)";
    try {
      await this.db.batch(
        entries.map((e) =>
          e.item.kind === "post"
            ? this.db.prepare(insert).bind(e.seq, e.feed_time, "post", e.item.slug, e.item.feed_revision, e.item.generation, null)
            : this.db.prepare(insert).bind(e.seq, e.feed_time, e.item.kind, null, null, null, e.item.id),
        ),
      );
      return true;
    } catch {
      return false;
    }
  }

  /** The feed entries in `range` (both bounds exclusive), newest first, at most `count`. */
  async feed(range: { above: number; below?: number | null }, count: number): Promise<FeedEntryWire[]> {
    const r = await this.db
      .prepare(
        "SELECT seq, feed_time, kind, slug, feed_revision, generation, item_id FROM feed_log WHERE seq > ?1 AND (?2 IS NULL OR seq < ?2) ORDER BY seq DESC LIMIT ?3",
      )
      .bind(range.above, range.below ?? null, count)
      .all<{ seq: number; feed_time: number; kind: string; slug: string | null; feed_revision: number | null; generation: number | null; item_id: string | null }>();
    return r.results.map((row) => ({
      seq: row.seq,
      feed_time: row.feed_time,
      item:
        row.kind === "post"
          ? { kind: "post", slug: row.slug ?? "", feed_revision: row.feed_revision ?? 0, generation: row.generation ?? 0 }
          : { kind: row.kind === "note" ? "note" : "featured", id: row.item_id ?? "" },
    })) as FeedEntryWire[];
  }

  /** The `notes` rows with these ids, as stored. */
  async noteRows(ids: readonly string[]): Promise<NoteRowRead[]> {
    if (ids.length === 0) return [];
    const r = await this.db
      .prepare(
        "SELECT id, body, body_sha256, unpublished_at IS NULL AS published FROM notes WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY id LIMIT ?2",
      )
      .bind(JSON.stringify(ids), ids.length)
      .all<{ id: string; body: string; body_sha256: string; published: number }>();
    return r.results.map((n) => ({ id: n.id, body: n.body, body_sha256: n.body_sha256, published: n.published === 1 }));
  }

  // ---------------------------------------------------------- fugue.search

  /** Where the next sync windows start, for Posts and for Notes. */
  async syncState(): Promise<{ post_after: string | undefined; note_after: string | undefined }> {
    const r = await this.db.prepare("SELECT post_after, note_after FROM search_state WHERE id = 1 LIMIT 1").first<{ post_after: string | null; note_after: string | null }>();
    if (r === null) throw new Error("search_state has no row");
    return { post_after: r.post_after ?? undefined, note_after: r.note_after ?? undefined };
  }

  /** `search_posts` rows after `after`, in slug order, at most `batch`. */
  async storedPosts(after: string | undefined, batch: number): Promise<{ slug: string; version: string }[]> {
    const r = await this.db
      .prepare("SELECT slug, version FROM search_posts WHERE (?1 IS NULL OR slug > ?1) ORDER BY slug LIMIT ?2")
      .bind(after ?? null, batch)
      .all<{ slug: string; version: string }>();
    return r.results;
  }

  /** `notes` rows' states after `after`, in id order, at most `batch`. */
  async noteStates(after: string | undefined, batch: number): Promise<{ id: string; body_sha256: string; published: boolean }[]> {
    const r = await this.db
      .prepare("SELECT id, body_sha256, unpublished_at IS NULL AS published FROM notes WHERE (?1 IS NULL OR id > ?1) ORDER BY id LIMIT ?2")
      .bind(after ?? null, batch)
      .all<{ id: string; body_sha256: string; published: number }>();
    return r.results.map((n) => ({ id: n.id, body_sha256: n.body_sha256, published: n.published === 1 }));
  }

  /** `search_notes` rows after `after`, in id order, at most `batch`. */
  async indexedNotes(after: string | undefined, batch: number): Promise<{ id: string; body_sha256: string }[]> {
    const r = await this.db
      .prepare("SELECT id, body_sha256 FROM search_notes WHERE (?1 IS NULL OR id > ?1) ORDER BY id LIMIT ?2")
      .bind(after ?? null, batch)
      .all<{ id: string; body_sha256: string }>();
    return r.results;
  }

  /** Statements that remove a key's rows from the full-text index. */
  removeRows(kind: "post" | "note", key: string): D1PreparedStatement[] {
    const table = kind === "post" ? "DELETE FROM search_posts WHERE slug = ?1" : "DELETE FROM search_notes WHERE id = ?1";
    return [this.db.prepare("DELETE FROM search WHERE kind = ?1 AND key = ?2").bind(kind, key), this.db.prepare(table).bind(key)];
  }

  /** Statements that add a key's rows to the full-text index. */
  addRows(kind: "post" | "note", key: string, version: string, text: string): D1PreparedStatement[] {
    const table = kind === "post" ? "INSERT INTO search_posts (slug, version) VALUES (?1, ?2)" : "INSERT INTO search_notes (id, body_sha256) VALUES (?1, ?2)";
    return [this.db.prepare("INSERT INTO search (kind, key, version, text) VALUES (?1, ?2, ?3, ?4)").bind(kind, key, version, text), this.db.prepare(table).bind(key, version)];
  }

  /** The statement that moves the sync windows on. */
  moveWindows(postAfter: string | null | undefined, noteAfter: string | null | undefined): D1PreparedStatement {
    return this.db.prepare("UPDATE search_state SET post_after = ?1, note_after = ?2 WHERE id = 1").bind(postAfter ?? null, noteAfter ?? null);
  }

  /** Runs one sync's statements as one transaction. False if it failed (another isolate's sync won the race): it rolled back whole. */
  async commit(statements: D1PreparedStatement[]): Promise<boolean> {
    try {
      await this.db.batch(statements);
      return true;
    } catch {
      return false;
    }
  }

  /** The full-text rows matching `match` (one bound parameter), best first, at most `limit`. */
  async match(match: string, limit: number): Promise<{ kind: string; key: string; version: string }[]> {
    const r = await this.db
      .prepare("SELECT kind, key, version FROM search WHERE search MATCH ?1 ORDER BY rank LIMIT ?2")
      .bind(match, limit)
      .all<{ kind: string; key: string; version: string }>();
    return r.results;
  }

  /** A Note's stored body and hash, or undefined. */
  async noteBody(id: string): Promise<{ body: string; body_sha256: string } | undefined> {
    const r = await this.db.prepare("SELECT body, body_sha256 FROM notes WHERE id = ?1 LIMIT 1").bind(id).first<{ body: string; body_sha256: string }>();
    return r ?? undefined;
  }

  // --------------------------------------------- the Owner's publishing (FUG-0004)

  /**
   * The index a publish builds on: the stored object read once, verified
   * against the floor with no cache, and its etag kept so the swap writes
   * only if it is still that object. "none" only while the floor is 0 (no
   * index was ever swapped in); a missing index above floor 0 was lost or
   * deleted, so it is unavailable like an unverifiable or gone-back one, and
   * no Owner Tool acts on it.
   */
  async ownerIndex(keys: IndexVerifyingKeys, environment: Environment): Promise<OwnerIndexRead> {
    return this.#ownerRead("post", (text, floor) => verifyPostIndex(text, keys, environment, floor));
  }

  /** The Page index a Page publish builds on (FUG-0014): read and verified exactly as `ownerIndex`, against the Page index's own floor. */
  async ownerPageIndex(keys: IndexVerifyingKeys, environment: Environment): Promise<OwnerIndexRead<PageIndex>> {
    return this.#ownerRead("page", (text, floor) => verifyPageIndex(text, keys, environment, floor));
  }

  async #ownerRead<I>(w: Writing, verify: (text: string, floor: number) => Promise<Result<I>>): Promise<OwnerIndexRead<I>> {
    let o: { text(): Promise<string>; readonly etag: string } | null;
    let text: string | undefined;
    try {
      o = await this.posts.get(STORES[w].index);
      text = o === null ? undefined : await o.text();
    } catch {
      return { kind: "unavailable", reason: "storage" };
    }
    const floor = await this.floor(w);
    if (floor === undefined) return { kind: "unavailable", reason: "floor-unavailable" };
    if (o === null || text === undefined) return floor === 0 ? { kind: "none", floor } : { kind: "unavailable", reason: "index-missing" };
    const verified = await verify(text, floor);
    if (!verified.ok) return { kind: "unavailable", reason: `index:${reasonOf(verified.error)}` };
    return { kind: "ok", index: verified.value, etag: o.etag, floor };
  }


  /** Stores a Post version's text under its hash; always written, so a racing withdraw can't leave a listed version missing. */
  async putPost(version: string, text: string): Promise<void> {
    await this.posts.put(postKey(version), text);
  }

  /** Stores a Page version's text under its hash (FUG-0014), always, as `putPost`. */
  async putPage(version: string, text: string): Promise<void> {
    await this.posts.put(pageKey(version), text);
  }

  /** A Page version's stored text, or undefined. */
  async pageText(version: string): Promise<string | undefined> {
    const o = await this.posts.get(pageKey(version));
    return o === null ? undefined : o.text();
  }

  /**
   * Swaps in the signed index `text` only if the stored one is still the
   * one read (`etag`), or, with none read, only if there still is none
   * (create-only, `If-None-Match: *`). False when another write won.
   */
  async swapIndex(text: string, etag: string | undefined, w: Writing = "post"): Promise<boolean> {
    const onlyIf = etag === undefined ? new Headers({ "If-None-Match": "*" }) : { etagMatches: etag };
    return (await this.posts.put(STORES[w].index, text, { onlyIf })) !== null;
  }

  /** Records that `version` of `slug` was listed by `generation` at `at` (unsigned history, D-232). */
  async recordListed(slug: string, version: string, at: number, generation: number, w: Writing = "post"): Promise<void> {
    await this.db
      .prepare(`INSERT INTO ${STORES[w].history} (slug, version, published_at, generation) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING`)
      .bind(slug, version, at, generation)
      .run();
  }

  /** Drops `slug`'s draft only if it is still `version` (a newer draft stays). */
  async dropDraftIf(slug: string, version: string, now: number, w: Writing = "post"): Promise<void> {
    await this.db.batch([this.db.prepare(`DELETE FROM ${STORES[w].drafts} WHERE slug = ?1 AND body_sha256 = ?2`).bind(slug, version), this.#restCodes(now)]);
  }

  /** `slug`'s history rows, newest first, at most `limit`. */
  async history(slug: string, limit: number): Promise<{ version: string; published_at: number; generation: number }[]> {
    const r = await this.db
      .prepare("SELECT version, max(published_at) AS published_at, max(generation) AS generation FROM post_history WHERE slug = ?1 GROUP BY version ORDER BY generation DESC LIMIT ?2")
      .bind(slug, limit)
      .all<{ version: string; published_at: number; generation: number }>();
    return r.results;
  }

  /** Whether `version` of `slug` was ever listed (a history row). */
  async wasListed(slug: string, version: string): Promise<boolean> {
    const r = await this.db.prepare("SELECT 1 AS n FROM post_history WHERE slug = ?1 AND version = ?2 LIMIT 1").bind(slug, version).first<{ n: number }>();
    return r !== null;
  }

  /** Deletes a stored version's text and its history rows. */
  async withdraw(slug: string, version: string): Promise<void> {
    await this.posts.delete(postKey(version));
    await this.db.prepare("DELETE FROM post_history WHERE slug = ?1 AND version = ?2").bind(slug, version).run();
  }

  // ------------------------------------------- the Confirmation questions (FUG-0018)

  /** Stores an open question in place of the one before it for the same Subject, Grant, Tool and slug, and deletes at most `sweep` ended ones. */
  async openQuestion(key: QuestionKey, row: QuestionRow & { readonly handle: string; readonly expires: number }, now: number, sweep: number): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM confirmations WHERE handle_sha256 IN (SELECT handle_sha256 FROM confirmations WHERE expires <= ?1 ORDER BY expires LIMIT ?2)").bind(now, sweep),
      this.db
        .prepare(
          "INSERT INTO confirmations (subject, grant_id, tool, slug, handle_sha256, args, question_sha256, generation, expires, used) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0) " +
            "ON CONFLICT (subject, grant_id, tool, slug) DO UPDATE SET handle_sha256 = excluded.handle_sha256, args = excluded.args, " +
            "question_sha256 = excluded.question_sha256, generation = excluded.generation, expires = excluded.expires, used = 0",
        )
        .bind(key.subject, key.grant, key.tool, key.slug, row.handle, key.args, row.question, row.generation, row.expires),
    ]);
  }

  /**
   * Claims the question `handle` (its SHA-256) for exactly this key: one
   * conditional UPDATE, so of two retries at once only one gets the row, and
   * a question asked for anyone or anything else is never spent.
   */
  async claimQuestion(key: QuestionKey, handle: string, now: number): Promise<QuestionRow | undefined> {
    const row = await this.db
      .prepare(
        "UPDATE confirmations SET used = 1 WHERE handle_sha256 = ?1 AND used = 0 AND expires > ?2 AND subject = ?3 AND grant_id = ?4 AND tool = ?5 AND slug = ?6 AND args = ?7 " +
          "RETURNING question_sha256 AS question, generation",
      )
      .bind(handle, now, key.subject, key.grant, key.tool, key.slug, key.args)
      .first<QuestionRow>();
    return row ?? undefined;
  }

  /** Why `handle` couldn't be claimed, for the log only. */
  async unclaimedReason(key: QuestionKey, handle: string, now: number): Promise<string> {
    const row = await this.db
      .prepare("SELECT subject, grant_id, tool, slug, args, expires, used FROM confirmations WHERE handle_sha256 = ?1 LIMIT 1")
      .bind(handle)
      .first<{ subject: string; grant_id: string; tool: string; slug: string; args: string; expires: number; used: number }>();
    if (row === null) return "question_unknown";
    if (row.subject !== key.subject) return "question_other_subject";
    if (row.grant_id !== key.grant) return "question_other_grant";
    if (row.tool !== key.tool) return "question_other_tool";
    if (row.slug !== key.slug || row.args !== key.args) return "question_other_arguments";
    if (row.used !== 0) return "question_used";
    return row.expires <= now ? "question_ended" : "question_raced";
  }

  // ------------------------------------------------- the Owner's drafts (FUG-0004)

  /**
   * Stores `body` (the core's canonical text) as `slug`'s draft, replacing
   * any earlier one. Text, version and draft code change in one statement
   * (FUG-0019), and a text stored again keeps its code.
   */
  async putDraft(slug: string, body: string, version: string, at: number, w: Writing = "post"): Promise<void> {
    const { drafts } = STORES[w];
    await this.#withNewCode(at, (code) => [
      this.db.prepare(`INSERT INTO draft_codes (code) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM ${drafts} WHERE slug = ?2 AND body_sha256 = ?3 AND code_version = ?3)`).bind(code, slug, version),
      this.db
        .prepare(
          `INSERT INTO ${drafts} (slug, body, body_sha256, updated_at, code, code_version) VALUES (?1, ?2, ?3, ?4, ?5, ?3) ` +
            "ON CONFLICT (slug) DO UPDATE SET body = excluded.body, body_sha256 = excluded.body_sha256, updated_at = excluded.updated_at, " +
            "code = CASE WHEN body_sha256 = excluded.body_sha256 AND code_version = excluded.code_version THEN code ELSE excluded.code END, code_version = excluded.code_version",
        )
        .bind(slug, body, version, at, code),
    ]);
  }

  /** Gives `slug`'s draft a code if it is still `version` and has none of its own: one stored by code from before FUG-0019. */
  async giveCode(slug: string, version: string, now: number, w: Writing = "post"): Promise<void> {
    const { drafts } = STORES[w];
    const without = "slug = ?2 AND body_sha256 = ?3 AND code_version IS NOT body_sha256";
    await this.#withNewCode(now, (code) => [
      this.db.prepare(`INSERT INTO draft_codes (code) SELECT ?1 WHERE EXISTS (SELECT 1 FROM ${drafts} WHERE ${without})`).bind(code, slug, version),
      this.db.prepare(`UPDATE ${drafts} SET code = ?1, code_version = body_sha256 WHERE ${without}`).bind(code, slug, version),
    ]);
  }

  /** Runs `writes` for a new code as one transaction, again with another when a draft has that one or had it lately; throws when it finds none. */
  async #withNewCode(now: number, writes: (code: string) => D1PreparedStatement[]): Promise<void> {
    for (let left = CODE_TRIES; ; left--) {
      try {
        await this.db.batch([this.db.prepare("DELETE FROM draft_codes WHERE free_after <= ?1").bind(now), ...writes(this.newCode()), this.#restCodes(now)]);
        return;
      } catch (e) {
        if (left <= 1 || !isClashOn(e, "draft_codes.code")) throw e;
      }
    }
  }

  /** Every code that no draft has any more starts its two days out of use. Runs in the batch of each write that can take a code from a draft. */
  #restCodes(now: number): D1PreparedStatement {
    return this.db
      .prepare(
        "UPDATE draft_codes SET free_after = ?1 WHERE free_after IS NULL " +
          "AND NOT EXISTS (SELECT 1 FROM post_drafts d WHERE d.code = draft_codes.code) AND NOT EXISTS (SELECT 1 FROM page_drafts d WHERE d.code = draft_codes.code)",
      )
      .bind(now + CODE_REST_SECS);
  }

  /** `slug`'s stored draft with its version and draft code, all from one read. No code: older code stored this text. */
  async codedDraft(slug: string, w: Writing = "post"): Promise<{ readonly text: string; readonly version: string; readonly code: string | null } | undefined> {
    const r = await this.db
      .prepare(`SELECT body AS text, body_sha256 AS version, CASE WHEN code_version = body_sha256 THEN code END AS code FROM ${STORES[w].drafts} WHERE slug = ?1 LIMIT 1`)
      .bind(slug)
      .first<{ text: string; version: string; code: string | null }>();
    return r ?? undefined;
  }

  /**
   * Stores a link to the draft that had `code` (FUG-0019), in one
   * transaction: at most `sweep` ended links go, and all but the newest
   * `most` of this draft's. A code is one stored draft's alone for longer
   * than a link lives, so a draft that changed starts a new count, and the
   * links to its earlier texts stay to say so.
   */
  async addLink(link: DraftLinkRow, now: number, most: number, sweep: number): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM draft_links WHERE secret_sha256 IN (SELECT secret_sha256 FROM draft_links WHERE ends <= ?1 ORDER BY ends LIMIT ?2)").bind(now, sweep),
      this.db
        .prepare("INSERT INTO draft_links (secret_sha256, kind, slug, version, code, ends) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
        .bind(link.secret_sha256, link.kind, link.slug, link.version, link.code, link.ends),
      // By rowid, the order they were stored in: two isolates' clocks may differ.
      this.db.prepare("DELETE FROM draft_links WHERE code = ?1 AND rowid NOT IN (SELECT rowid FROM draft_links WHERE code = ?1 ORDER BY rowid DESC LIMIT ?2)").bind(link.code, most),
    ]);
  }

  /** The link kept under this SHA-256, if it hasn't ended by `now`. An ended row can still be stored: only a new link sweeps them. */
  async liveLink(secretSha256: string, now: number): Promise<Omit<DraftLinkRow, "secret_sha256" | "ends"> | undefined> {
    const r = await this.db.prepare("SELECT kind, slug, version, code FROM draft_links WHERE secret_sha256 = ?1 AND ends > ?2").bind(secretSha256, now).first<Omit<DraftLinkRow, "secret_sha256" | "ends">>();
    return r ?? undefined;
  }

  /** `slug`'s stored draft text, or undefined. The stored hash is never trusted: the core hashes the text again. */
  async draft(slug: string, w: Writing = "post"): Promise<string | undefined> {
    const r = await this.db.prepare(`SELECT body FROM ${STORES[w].drafts} WHERE slug = ?1 LIMIT 1`).bind(slug).first<{ body: unknown }>();
    return r !== null && typeof r.body === "string" ? r.body : undefined;
  }

  /** At most `limit` drafts' slugs, stored versions and times, by slug. */
  async drafts(limit: number, w: Writing = "post"): Promise<{ slug: string; version: string; updated_at: number }[]> {
    const r = await this.db
      .prepare(`SELECT slug, body_sha256 AS version, updated_at FROM ${STORES[w].drafts} ORDER BY slug LIMIT ?1`)
      .bind(limit)
      .all<{ slug: string; version: string; updated_at: number }>();
    return r.results;
  }

  /** Deletes `slug`'s draft. Whether there was one. */
  async discardDraft(slug: string, now: number, w: Writing = "post"): Promise<boolean> {
    const [r] = await this.db.batch([this.db.prepare(`DELETE FROM ${STORES[w].drafts} WHERE slug = ?1 RETURNING slug`).bind(slug), this.#restCodes(now)]);
    return rowsOf(r).length > 0;
  }

  // ------------------------------------------------- readers' words (FUG-0005)

  /**
   * Stores a Response and its duplicate key in one transaction. The key's
   * primary key decides between two identical sends: the second is
   * `duplicate` and stores nothing. Any other failure throws.
   */
  async storeResponse(r: StoredResponse, expired?: number): Promise<"stored" | "duplicate"> {
    // An expired key is deleted first, only if it is still the one read
    // (same stored_at), so a racing fresh key is never removed.
    const clear = expired === undefined ? [] : [this.db.prepare("DELETE FROM duplicate_keys WHERE key = ?1 AND stored_at = ?2").bind(r.duplicate_key, expired)];
    try {
      await this.db.batch([
        ...clear,
        this.db.prepare("INSERT INTO duplicate_keys (key, stored_at) VALUES (?1, ?2)").bind(r.duplicate_key, r.arrived),
        this.db
          .prepare("INSERT INTO responses (id, post, sender_key, ip_key, row, disposition, featured, arrived, handled, queued_at, duplicate_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, NULL, NULL, ?8)")
          .bind(r.id, r.post, r.sender_key, r.ip_key, r.row, r.disposition, r.arrived, r.duplicate_key),
      ]);
      return "stored";
    } catch (e) {
      if (isClashOn(e, "duplicate_keys.key")) return "duplicate";
      throw e;
    }
  }

  /** When the duplicate key `key` was stored, if it is. */
  async duplicateStoredAt(key: string): Promise<number | undefined> {
    const r = await this.db.prepare("SELECT stored_at FROM duplicate_keys WHERE key = ?1 LIMIT 1").bind(key).first<{ stored_at: number }>();
    return r?.stored_at;
  }

  /**
   * Reserves one send in the Send log and reads, in the same transaction,
   * the counts the limits need (this send included): the sender's sends of
   * `kind` to `post` and to any Post since `hourStart` and `dayStart`, and
   * everyone's sends of `kind` since `utcDayStart`. Gives the reservation's
   * row id, to release it if the core refuses.
   */
  async reserve(kind: SendKind, senderKey: string, post: string, at: number, since: Windows): Promise<Reserved> {
    const [inserted, mine, everyone] = await this.db.batch([
      this.db.prepare("INSERT INTO sends (kind, sender_key, post, at) VALUES (?1, ?2, ?3, ?4) RETURNING rowid AS id").bind(kind, senderKey, post, at),
      this.db
        .prepare(
          "SELECT COALESCE(SUM(post = ?3 AND at >= ?4), 0) AS post_hour, COUNT(post = ?3 OR NULL) AS post_day, COALESCE(SUM(at >= ?4), 0) AS all_hour, COUNT(*) AS all_day FROM sends WHERE kind = ?1 AND sender_key = ?2 AND at >= ?5",
        )
        .bind(kind, senderKey, post, since.hour, since.day),
      this.db.prepare("SELECT COUNT(*) AS n FROM sends WHERE kind = ?1 AND at >= ?2").bind(kind, since.utcDay),
    ]);
    const id = rowsOf<{ id: number }>(inserted)[0]?.id;
    const c = rowsOf<SendCounts>(mine)[0];
    const n = rowsOf<{ n: number }>(everyone)[0]?.n;
    if (id === undefined || c === undefined || n === undefined) throw new Error("reservation not read back");
    return { id, counts: c, everyone: n };
  }

  /** Releases a reservation the core refused. */
  async release(id: number): Promise<void> {
    await this.db.prepare("DELETE FROM sends WHERE rowid = ?1").bind(id).run();
  }

  /**
   * Reserves one Reaction or Vote in the Send log and reads, in the same
   * transaction, the sender's Reactions and Votes together since
   * `hourStart`, this one included (D-113 counts them as one limit).
   */
  async reserveTally(kind: "reaction" | "vote", senderKey: string, post: string, at: number, hourStart: number): Promise<{ id: number; hour: number }> {
    const [inserted, mine] = await this.db.batch([
      this.db.prepare("INSERT INTO sends (kind, sender_key, post, at) VALUES (?1, ?2, ?3, ?4) RETURNING rowid AS id").bind(kind, senderKey, post, at),
      this.db.prepare("SELECT COUNT(*) AS n FROM sends WHERE kind IN ('reaction', 'vote') AND sender_key = ?1 AND at >= ?2").bind(senderKey, hourStart),
    ]);
    const id = rowsOf<{ id: number }>(inserted)[0]?.id;
    const hour = rowsOf<{ n: number }>(mine)[0]?.n;
    if (id === undefined || hour === undefined) throw new Error("reservation not read back");
    return { id, hour };
  }

  /** The sender's stored Reaction word for `post`, if any. */
  async reaction(post: string, senderKey: string): Promise<string | undefined> {
    const r = await this.db.prepare("SELECT reaction FROM reactions WHERE post = ?1 AND sender_key = ?2 LIMIT 1").bind(post, senderKey).first<{ reaction: string }>();
    return r?.reaction;
  }

  /** The sender's stored choice in `poll` of `post`, if any. */
  async vote(post: string, poll: string, senderKey: string): Promise<string | undefined> {
    const r = await this.db
      .prepare("SELECT choice FROM votes WHERE post = ?1 AND poll = ?2 AND sender_key = ?3 LIMIT 1")
      .bind(post, poll, senderKey)
      .first<{ choice: string }>();
    return r?.choice;
  }

  /**
   * Sets the sender's one Reaction to `post`, replacing any earlier one (the
   * primary key is the Post and the sender), and reads the Post's grouped
   * Reaction counts back in the same transaction.
   */
  async setReaction(post: string, senderKey: string, verified: boolean, reaction: string, at: number, ceiling: number): Promise<TallyCounts> {
    const [, counts] = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO reactions (post, sender_key, verified, reaction, at) VALUES (?1, ?2, ?3, ?4, ?5) " +
            "ON CONFLICT (post, sender_key) DO UPDATE SET verified = excluded.verified, reaction = excluded.reaction, at = excluded.at",
        )
        .bind(post, senderKey, verified ? 1 : 0, reaction, at),
      this.db.prepare("SELECT verified, reaction AS value, COUNT(*) AS n FROM reactions WHERE post = ?1 GROUP BY verified, reaction ORDER BY reaction LIMIT ?2").bind(post, ceiling + 1),
    ]);
    return grouped(rowsOf<GroupRow>(counts), ceiling);
  }

  /** The Post's grouped Reaction counts, without writing. */
  async reactionCounts(post: string, ceiling: number): Promise<TallyCounts> {
    const r = await this.db
      .prepare("SELECT verified, reaction AS value, COUNT(*) AS n FROM reactions WHERE post = ?1 GROUP BY verified, reaction ORDER BY reaction LIMIT ?2")
      .bind(post, ceiling + 1)
      .all<GroupRow>();
    return grouped(r.results, ceiling);
  }

  /**
   * Sets the sender's one Vote in `poll` of `post`, replacing any earlier
   * one (the primary key is the Post, the Poll and the sender, so a burst
   * moves the Poll by at most one), and reads the Poll's grouped counts
   * back in the same transaction.
   */
  async setVote(post: string, poll: string, senderKey: string, verified: boolean, choice: string, at: number, ceiling: number): Promise<TallyCounts> {
    const [, counts] = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO votes (post, poll, sender_key, verified, choice, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) " +
            "ON CONFLICT (post, poll, sender_key) DO UPDATE SET verified = excluded.verified, choice = excluded.choice, at = excluded.at",
        )
        .bind(post, poll, senderKey, verified ? 1 : 0, choice, at),
      this.db
        .prepare("SELECT verified, choice AS value, COUNT(*) AS n FROM votes WHERE post = ?1 AND poll = ?2 GROUP BY verified, choice ORDER BY choice LIMIT ?3")
        .bind(post, poll, ceiling + 1),
    ]);
    return grouped(rowsOf<GroupRow>(counts), ceiling);
  }

  /** A Poll's grouped counts, without writing. */
  async pollCounts(post: string, poll: string, ceiling: number): Promise<TallyCounts> {
    const r = await this.db
      .prepare("SELECT verified, choice AS value, COUNT(*) AS n FROM votes WHERE post = ?1 AND poll = ?2 GROUP BY verified, choice ORDER BY choice LIMIT ?3")
      .bind(post, poll, ceiling + 1)
      .all<GroupRow>();
    return grouped(r.results, ceiling);
  }

  /** Records that the Response `id`'s moderation job is on the Queue. */
  async markQueued(id: string, at: number): Promise<void> {
    await this.db.prepare("UPDATE responses SET queued_at = ?2 WHERE id = ?1 AND queued_at IS NULL").bind(id, at).run();
  }

  /**
   * The sender's Responses that arrived at or after `since` (the core's
   * listing window start), newest first, at most `limit`. No Disposition or
   * text is read: only the reference, Post, arrival and whether handled.
   */
  async myResponses(senderKey: string, since: number, limit: number): Promise<{ reference: string; post: string; arrived: number; handled: boolean }[]> {
    const r = await this.db
      .prepare("SELECT id, post, arrived, handled IS NOT NULL AS handled FROM responses WHERE sender_key = ?1 AND arrived >= ?2 ORDER BY arrived DESC, id LIMIT ?3")
      .bind(senderKey, since, limit)
      .all<{ id: string; post: string; arrived: number; handled: number }>();
    return r.results.map((row) => ({ reference: row.id, post: row.post, arrived: row.arrived, handled: row.handled === 1 }));
  }

  /**
   * Withdraws the sender's Response `id`, in one transaction: its featured
   * Feed entry, its duplicate key (only the one stored with this Response:
   * an expired key can be reused by a later Response), then the Response.
   * Every statement is keyed by the sender too, so another sender's or an
   * unknown reference changes nothing. The Send log is untouched, so a
   * withdrawn Response still counts toward the limits.
   */
  async withdrawResponse(id: string, senderKey: string): Promise<void> {
    await this.db.batch([
      this.db
        .prepare("DELETE FROM feed_log WHERE kind = 'featured' AND item_id = ?1 AND EXISTS (SELECT 1 FROM responses WHERE id = ?1 AND sender_key = ?2)")
        .bind(id, senderKey),
      this.db
        .prepare(
          "DELETE FROM duplicate_keys WHERE EXISTS (SELECT 1 FROM responses r WHERE r.id = ?1 AND r.sender_key = ?2 AND r.duplicate_key = duplicate_keys.key AND r.arrived = duplicate_keys.stored_at)",
        )
        .bind(id, senderKey),
      this.db.prepare("DELETE FROM responses WHERE id = ?1 AND sender_key = ?2").bind(id, senderKey),
    ]);
  }

  /** Undoes a stored Response whose Queue send failed: it and its duplicate key, in one transaction. */
  async unstoreResponse(id: string, duplicateKey: string): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM duplicate_keys WHERE key = ?1").bind(duplicateKey),
      this.db.prepare("DELETE FROM responses WHERE id = ?1").bind(id),
    ]);
  }
}

/** What a Send log row records. */
export type SendKind = "response" | "reaction" | "vote";
/** The window starts the limits count from, in Unix seconds. */
export type Windows = { readonly hour: number; readonly day: number; readonly utcDay: number };
/** A sender's sends of one kind, this one included. */
export type SendCounts = { readonly post_hour: number; readonly post_day: number; readonly all_hour: number; readonly all_day: number };
/** A reservation: its row id, the sender's counts and everyone's count today, each including it. */
export type Reserved = { readonly id: number; readonly counts: SendCounts; readonly everyone: number };

/** A Response row as fugue.respond stores it: `row` is the core's Response JSON, `disposition` the core's pending word. */
export type StoredResponse = {
  readonly id: string;
  readonly post: string;
  readonly sender_key: string;
  readonly ip_key: string | null;
  readonly row: string;
  readonly disposition: string;
  readonly arrived: number;
  readonly duplicate_key: string;
};

/** One grouped count row: verified or web, the value, how many. */
type GroupRow = { verified: number; value: string; n: number };
/** Grouped counts, verified and web apart, and whether there were more groups than `ceiling`. */
export type TallyCounts = { readonly verified: Record<string, number>; readonly web: Record<string, number>; readonly overCeiling: boolean };

function grouped(rows: readonly GroupRow[], ceiling: number): TallyCounts {
  const out = { verified: {} as Record<string, number>, web: {} as Record<string, number> };
  for (const r of rows.slice(0, ceiling)) out[r.verified === 1 ? "verified" : "web"][r.value] = r.n;
  return { ...out, overCeiling: rows.length > ceiling };
}

/** Whether a D1 failure is `column`'s primary key refusing a second row, and nothing else. */
function isClashOn(e: unknown, column: "duplicate_keys.key" | "draft_codes.code"): boolean {
  const message = e instanceof Error ? `${e.message} ${e.cause instanceof Error ? e.cause.message : ""}` : "";
  return message.includes(`UNIQUE constraint failed: ${column}`);
}

function randomCode(): string {
  return draftCode(crypto.getRandomValues(new Uint32Array(1))[0] ?? 0);
}

function rowsOf<T>(result: unknown): T[] {
  return ((result as { results?: T[] } | undefined)?.results ?? []) as T[];
}
