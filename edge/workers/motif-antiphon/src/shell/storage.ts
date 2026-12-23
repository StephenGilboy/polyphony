// Antiphon's storage (ANT-0003): D1 `DB` (migrations/). Every query is
// parameterised and every read has a LIMIT. Nothing here decides anything:
// every value read goes to antiphon-core (through @polyphony/antiphon),
// which checks it again.
import type { VocabularyVersion } from "../domain/owner.ts";

// The parts of workerd's D1 binding Antiphon uses, declared here rather
// than pulling in @cloudflare/workers-types.
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
/** What a statement's run or a batch entry answers: the rows a SELECT read, and how many rows a write changed. */
export interface D1Result<T = Record<string, unknown>> {
  readonly results?: T[];
  readonly meta?: { readonly changes?: number };
}
export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}
/** The part of a Queue producer binding Antiphon uses. */
export interface Queue {
  send(body: unknown): Promise<unknown>;
}

/** A Message to store: antiphon-core's Accepted answer, with the reference, sender key and minute the shell gives it. */
export type NewMessage = {
  readonly reference: string;
  readonly senderKey: string;
  readonly stored: string;
  readonly hash: string;
  readonly duplicateKey: string;
  readonly category: string;
  readonly formRevision: string;
  readonly minute: number;
};

/** A Category's form revision, as antiphon-core answers it. */
export type CategoryForm = { readonly category: string; readonly revision: string };

/** One count the send adds to, and the most it may reach. */
export type Counted = { readonly key: string; readonly start: number; readonly max: number };

/** What a send stored: a new Message, or a raised count on the duplicate it matched. */
export type Stored = { readonly kind: "new" | "duplicate"; readonly reference: string };

/** The most Messages antiphon.my_messages answers: a structural bound on one read, not a send limit. */
export const MY_MESSAGES_LIMIT = 100;

/** One of a sender's Messages as stored. */
export type MineRow = { readonly reference: unknown; readonly stored: unknown; readonly state: unknown; readonly arrived_minute: unknown };

/** One AntiphonStore per env object, never a module-level variable. */
export class AntiphonStore {
  constructor(private readonly db: D1Database) {}

  /** The Owner's current Vocabulary text, exactly as stored, or null when none is set (D-104). */
  async vocabulary(): Promise<string | null> {
    return (await this.vocabularyVersion(undefined))?.body ?? null;
  }

  /** The Vocabulary version `revision`, or the current one (the highest) when undefined; null when there is none. */
  async vocabularyVersion(revision: number | undefined): Promise<VocabularyVersion | null> {
    const columns = "SELECT revision, body, set_minute AS minute, grant_id AS \"grant\" FROM vocabulary_versions";
    const statement =
      revision === undefined ? this.db.prepare(`${columns} ORDER BY revision DESC LIMIT 1`) : this.db.prepare(`${columns} WHERE revision = ? LIMIT 1`).bind(revision);
    return statement.first<VocabularyVersion>();
  }

  /**
   * Stores `next` as the current Vocabulary in one batch, whose guard fails
   * (and rolls it all back) unless the revision before it is still the
   * current one. A form an earlier version already has keeps pointing there.
   */
  async addVocabulary(next: VocabularyVersion, forms: readonly CategoryForm[]): Promise<void> {
    const db = this.db;
    await db.batch([
      db.prepare("INSERT INTO write_guard (ok) SELECT COALESCE(MAX(revision), 0) = ? FROM vocabulary_versions").bind(next.revision - 1),
      db.prepare("INSERT INTO vocabulary_versions (revision, body, set_minute, grant_id) VALUES (?, ?, ?, ?)").bind(next.revision, next.body, next.minute, next.grant),
      ...forms.map((f) =>
        db.prepare("INSERT INTO vocabulary_forms (category, form_revision, revision) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(f.category, f.revision, next.revision),
      ),
      db.prepare("DELETE FROM write_guard"),
    ]);
  }

  /**
   * Stores a send in one batch, which D1 runs as one transaction on its
   * single writer, in this order: each count + 1; a row into limit_guard
   * when any count is now over its most, whose CHECK fails and rolls the
   * whole batch back (no count, no Message); then the duplicate's count + 1
   * when one arrived within the window, else the new Message; then which
   * reference that was. Throws on any failure; the caller tells the limit
   * from anything else by the constraint's name.
   */
  async storeSend(m: NewMessage, counts: readonly Counted[], duplicateSince: number): Promise<Stored> {
    const db = this.db;
    const bump = counts.map((c) =>
      db.prepare("INSERT INTO counts (key, window_start, n) VALUES (?, ?, 1) ON CONFLICT (key, window_start) DO UPDATE SET n = n + 1").bind(c.key, c.start),
    );
    const over = counts.map(() => "(SELECT n FROM counts WHERE key = ? AND window_start = ?) > ?").join(" OR ");
    const guard = db.prepare(`INSERT INTO limit_guard (reached) SELECT 1 WHERE ${over}`).bind(...counts.flatMap((c) => [c.key, c.start, c.max]));
    const duplicate = db
      .prepare("UPDATE messages SET count = count + 1 WHERE duplicate_key = ? AND arrived_minute >= ?")
      .bind(m.duplicateKey, duplicateSince);
    const insert = db
      .prepare(
        "INSERT INTO messages (reference, sender_key, stored, hash, duplicate_key, category, form_revision, arrived_minute) " +
          "SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM messages WHERE duplicate_key = ? AND arrived_minute >= ?)",
      )
      .bind(m.reference, m.senderKey, m.stored, m.hash, m.duplicateKey, m.category, m.formRevision, m.minute, m.duplicateKey, duplicateSince);
    const which = db
      .prepare("SELECT reference FROM messages WHERE duplicate_key = ? AND arrived_minute >= ? ORDER BY arrived_minute DESC, reference LIMIT 1")
      .bind(m.duplicateKey, duplicateSince);
    const answers = await db.batch([...bump, guard, duplicate, insert, which]);
    const inserted = answers[bump.length + 2]?.meta?.changes === 1;
    const reference = (answers[bump.length + 3]?.results?.[0] as { reference?: unknown } | undefined)?.reference;
    if (typeof reference !== "string") throw new Error("send: no Message after the batch");
    return { kind: inserted ? "new" : "duplicate", reference };
  }

  /** Records that the Message `reference` was put on the Triage Queue at `minute` (ANT-0004's sweep queues the rest). */
  async markQueued(reference: string, minute: number): Promise<void> {
    await this.db.prepare("UPDATE messages SET queued_at = ? WHERE reference = ? AND queued_at IS NULL").bind(minute, reference).run();
  }

  /** The most recent Messages whose sender key is `senderKey` (at most MY_MESSAGES_LIMIT), newest first (by minute, then by the order they were stored). Each is checked again by antiphon-core. */
  async messagesOf(senderKey: string): Promise<MineRow[]> {
    const { results } = await this.db
      .prepare("SELECT reference, stored, state, arrived_minute FROM messages WHERE sender_key = ? ORDER BY arrived_minute DESC, rowid DESC LIMIT ?")
      .bind(senderKey, MY_MESSAGES_LIMIT)
      .all<MineRow>();
    return results;
  }
}
