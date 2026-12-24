// Antiphon's storage (ANT-0003): D1 `DB` (migrations/). Every query is
// parameterised and every read has a LIMIT. Nothing here decides anything:
// every value read goes to antiphon-core (through @polyphony/antiphon),
// which checks it again.
import { type Copies, type InboxFilter, type InboxPlace, type MarkPlace, PAGE } from "../domain/inbox.ts";
import type { RetentionCutoffs } from "@polyphony/antiphon";
import { type MarkName, type State, TOOL_STATE_SET, TOOL_TRIAGE_SET } from "../domain/names.ts";
import type { VocabularyVersion } from "../domain/owner.ts";
import type { Change } from "../domain/writing.ts";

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

/** One count the send adds to, and the most it may reach. `shared`: everyone's, which a Blocked sender doesn't raise. */
export type Counted = { readonly key: string; readonly start: number; readonly max: number; readonly shared: boolean };

/** What a send stored: a new Message, a Blocked sender's row without its text, or neither, for the duplicate it matched. */
export type Stored = { readonly kind: "new" | "blocked" | "duplicate"; readonly reference: string };

/** The most Messages antiphon.my_messages answers: a structural bound on one read, not a send limit. */
export const MY_MESSAGES_LIMIT = 100;

/** One of a sender's Messages as stored; `stored` is null for a send dropped while they were Blocked. */
export type MineRow = { readonly reference: unknown; readonly stored: unknown; readonly state: unknown; readonly arrived_minute: unknown };

/** A Message's three records, as stored: null where it has none. */
type Records = { readonly triage: string | null; readonly correction: string | null };
/** One Message as the Owner's reads take it. */
export type StoredRow = Records & {
  readonly reference: string;
  readonly stored: string;
  readonly state: string;
  readonly minute: number;
  readonly handled_minute: number | null;
  /** Since when it has been Spam; null when its copy doesn't say Spam, whatever the column holds. */
  readonly spam_minute: number | null;
};
/** A Message whose copies say it has been Spam long enough. `row`: its place in the table. */
export type DueSpam = Records & { readonly reference: string; readonly stored: string; readonly row: number };
/** An inbox row, with its place in the order and its copies (`tags`: a JSON list). */
export type InboxStored = StoredRow & InboxPlace & { readonly category: string; readonly tags: string };
/** A Message with the Vocabulary that has its form, and what the Owner was told about it. */
export type MessageStored = StoredRow & { readonly form_vocabulary: string | null; readonly plan: string | null; readonly sent_at: number | null };
/** A Mark, never with its SubjectId. `stored`: a Message of theirs that is still kept. */
export type MarkStored = MarkPlace & { readonly reference: string; readonly mark: string; readonly stored: string | null; readonly dropped: number | null };

/** When the Owner wrote something, and through which Grant. */
export type By = { readonly minute: number; readonly grant: string };
/** Whom a reference names: the Mark set through it, and the Message that has it, null where there is none. */
export type MarkTarget = { readonly subject: string | null; readonly stored: string | null };
/** What the store knows of a sender: their Mark, and whether a Message of theirs is handled and isn't Spam (D-445). */
export type SenderFacts = { readonly mark: MarkName; readonly handled: boolean };

const RECORDS =
  "m.reference, m.stored, m.state, m.arrived_minute AS minute, m.handled_minute, CASE m.priority WHEN 0 THEN m.spam_minute END AS spam_minute, " +
  "t.record AS triage, c.record AS correction";
const FROM_RECORDS = "FROM messages m LEFT JOIN triage t ON t.reference = m.reference LEFT JOIN corrections c ON c.reference = m.reference";

// antiphon-core's schedule (its `deletion_day`) on plain columns, for the purge
// and for every read. Each takes its cutoffs in the order they are listed. A
// test holds them to deletion_day.
/** Takes `spam`. */
const DUE_SPAM = "m.priority = 0 AND m.spam_minute < ?";
/** Takes `handled`. */
const DUE_HANDLED = "m.state = 'handled' AND m.handled_minute < ?";
/** Takes `unhandled`, then `handled`. */
const DUE_UNHANDLED = "(m.state <> 'handled' OR m.handled_minute IS NULL) AND m.arrived_minute < ? AND (m.handled_minute IS NULL OR m.handled_minute < ?)";
/** Not due: IS NOT TRUE, because a comparison with an empty column is neither. */
const KEPT = `(${DUE_SPAM} OR ${DUE_HANDLED} OR ${DUE_UNHANDLED}) IS NOT TRUE`;
const keptBy = (c: RetentionCutoffs): readonly number[] => [c.spam, c.handled, c.unhandled, c.handled];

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
   *
   * Every statement asks for itself whether the sender is Blocked now, so a
   * block set a moment ago counts, and the batch is the same for everyone
   * (D-444). For a Blocked sender the shared count (`shared`) doesn't rise
   * but refuses as if it had, no Message changes, and a new text leaves only
   * a row in blocked_sends.
   */
  async storeSend(m: NewMessage, counts: readonly Counted[], duplicateSince: number): Promise<Stored> {
    const db = this.db;
    const blocked = "EXISTS (SELECT 1 FROM senders WHERE subject = ? AND mark = 'blocked')";
    const bump = counts.map((c) =>
      db
        .prepare(`INSERT INTO counts (key, window_start, n) SELECT ?, ?, 1 WHERE NOT (? AND ${blocked}) ON CONFLICT (key, window_start) DO UPDATE SET n = n + 1`)
        .bind(c.key, c.start, c.shared ? 1 : 0, m.senderKey),
    );
    const over = counts.map(() => `(SELECT n FROM counts WHERE key = ? AND window_start = ?) + (? AND ${blocked}) > ?`).join(" OR ");
    const guard = db
      .prepare(`INSERT INTO limit_guard (reached) SELECT 1 WHERE ${over}`)
      .bind(...counts.flatMap((c) => [c.key, c.start, c.shared ? 1 : 0, m.senderKey, c.max]));
    const duplicate = db
      .prepare(`UPDATE messages SET count = count + 1 WHERE duplicate_key = ? AND arrived_minute >= ? AND NOT ${blocked}`)
      .bind(m.duplicateKey, duplicateSince, m.senderKey);
    const notRepeated = (table: string) => `NOT EXISTS (SELECT 1 FROM ${table} WHERE duplicate_key = ? AND arrived_minute >= ?)`;
    const insert = db
      .prepare(
        "INSERT INTO messages (reference, sender_key, stored, hash, duplicate_key, category, shown_category, form_revision, arrived_minute) " +
          `SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${notRepeated("messages")} AND NOT ${blocked}`,
      )
      .bind(m.reference, m.senderKey, m.stored, m.hash, m.duplicateKey, m.category, m.category, m.formRevision, m.minute, m.duplicateKey, duplicateSince, m.senderKey);
    const drop = db
      .prepare(
        "INSERT INTO blocked_sends (reference, sender_key, duplicate_key, arrived_minute) " +
          `SELECT ?, ?, ?, ? WHERE ${notRepeated("messages")} AND ${notRepeated("blocked_sends")} AND ${blocked}`,
      )
      .bind(m.reference, m.senderKey, m.duplicateKey, m.minute, m.duplicateKey, duplicateSince, m.duplicateKey, duplicateSince, m.senderKey);
    // What was dropped while they were blocked is no duplicate once they aren't.
    const which = db
      .prepare(
        "SELECT reference FROM (" +
          "SELECT reference, arrived_minute, 1 AS kept FROM messages WHERE duplicate_key = ? AND arrived_minute >= ? " +
          `UNION ALL SELECT reference, arrived_minute, 0 FROM blocked_sends WHERE duplicate_key = ? AND arrived_minute >= ? AND ${blocked}` +
          ") ORDER BY arrived_minute DESC, kept DESC, reference LIMIT 1",
      )
      .bind(m.duplicateKey, duplicateSince, m.duplicateKey, duplicateSince, m.senderKey);
    const answers = (await db.batch([...bump, guard, duplicate, insert, drop, which])).slice(bump.length + 2);
    const landed = (n: number) => answers[n]?.meta?.changes === 1;
    const reference = (answers[2]?.results?.[0] as { reference?: unknown } | undefined)?.reference;
    if (typeof reference !== "string") throw new Error("send: no Message after the batch");
    return { kind: landed(0) ? "new" : landed(1) ? "blocked" : "duplicate", reference };
  }

  /** Records that the Message `reference` was put on the Triage Queue at `minute` (ANT-0004's sweep queues the rest). */
  async markQueued(reference: string, minute: number): Promise<void> {
    await this.db.prepare("UPDATE messages SET queued_at = ? WHERE reference = ? AND queued_at IS NULL").bind(minute, reference).run();
  }

  /** A page of the inbox and one more, without what is due: highest Priority first, newest first within it. Every filter is a bound value. */
  async inbox(f: InboxFilter, cutoffs: RetentionCutoffs): Promise<InboxStored[]> {
    const where: string[] = [];
    const values: unknown[] = [];
    const only = (sql: string, ...v: unknown[]) => {
      where.push(sql);
      values.push(...v);
    };
    only(KEPT, ...keptBy(cutoffs));
    if (f.state === undefined) only("m.state IN ('received', 'read')");
    else only("m.state = ?", f.state);
    if (f.priority !== undefined) only("m.priority = ?", f.priority);
    if (f.category !== undefined) only("m.shown_category = ?", f.category);
    if (f.tag !== undefined) only("EXISTS (SELECT 1 FROM message_tags g WHERE g.reference = m.reference AND g.tag = ?)", f.tag);
    if (f.after !== undefined) only("(m.priority, m.arrived_minute, m.rowid) < (?, ?, ?)", f.after.priority, f.after.minute, f.after.row);
    const { results } = await this.db
      .prepare(
        `SELECT ${RECORDS}, m.rowid AS "row", m.priority, m.shown_category AS category, ` +
          "(SELECT json_group_array(g.tag) FROM message_tags g WHERE g.reference = m.reference) AS tags " +
          `${FROM_RECORDS} WHERE ${where.join(" AND ")} ORDER BY m.priority DESC, m.arrived_minute DESC, m.rowid DESC LIMIT ?`,
      )
      .bind(...values, PAGE + 1)
      .all<InboxStored>();
    return results;
  }

  /** The Message `reference`, or null when there is none or it is due. */
  async message(reference: string, cutoffs: RetentionCutoffs): Promise<MessageStored | null> {
    return this.db
      .prepare(
        `SELECT ${RECORDS}, n.plan, n.sent_at, ` +
          "(SELECT v.body FROM vocabulary_forms f JOIN vocabulary_versions v ON v.revision = f.revision WHERE f.category = m.category AND f.form_revision = m.form_revision) AS form_vocabulary " +
          `${FROM_RECORDS} LEFT JOIN notifications n ON n.reference = m.reference WHERE m.reference = ? AND ${KEPT} LIMIT 1`,
      )
      .bind(reference, ...keptBy(cutoffs))
      .first<MessageStored>();
  }

  /**
   * A page of Marks and one more, newest first. Each has the Message it was
   * set through, else the sender's latest, else none (one that is due is
   * none); and for a Blocked sender how many sends were dropped in the time
   * their rows are kept (D-444).
   */
  async marks(after: MarkPlace | undefined, cutoffs: RetentionCutoffs): Promise<MarkStored[]> {
    const { results } = await this.db
      .prepare(
        'SELECT s.rowid AS "row", s.marked_minute AS minute, s.reference, s.mark, ' +
          `(SELECT m.stored FROM messages m WHERE m.sender_key = s.subject AND ${KEPT} ORDER BY m.reference = s.reference DESC, m.arrived_minute DESC, m.rowid DESC LIMIT 1) AS stored, ` +
          "CASE s.mark WHEN 'blocked' THEN (SELECT COUNT(*) FROM blocked_sends b WHERE b.sender_key = s.subject AND b.arrived_minute >= ?) END AS dropped " +
          `FROM senders s ${after === undefined ? "" : "WHERE (s.marked_minute, s.rowid) < (?, ?) "}ORDER BY s.marked_minute DESC, s.rowid DESC LIMIT ?`,
      )
      .bind(...keptBy(cutoffs), cutoffs.spam, ...(after === undefined ? [] : [after.minute, after.row]), PAGE + 1)
      .all<MarkStored>();
    return results;
  }

  /**
   * What writes a Message's copies, and the only thing that does after its
   * send: for the batch that also writes the record they come from. The 30
   * days Spam is kept start at `minute` unless the copies already say Spam,
   * and stop when it isn't Spam (D-448); null never starts them.
   */
  private copyStatements(reference: string, copies: Copies, minute: number | null): D1PreparedStatement[] {
    const db = this.db;
    return [
      db
        .prepare("UPDATE messages SET priority = ?1, shown_category = ?2, spam_minute = CASE WHEN ?1 <> 0 THEN NULL WHEN priority = 0 THEN COALESCE(spam_minute, ?3) ELSE ?3 END WHERE reference = ?4")
        .bind(copies.priority, copies.category, minute, reference),
      db.prepare("DELETE FROM message_tags WHERE reference = ?").bind(reference),
      ...copies.tags.map((tag) => db.prepare("INSERT INTO message_tags (reference, tag) VALUES (?, ?)").bind(reference, tag)),
    ];
  }

  /**
   * Puts a Message's copies right, unless it is gone or a record isn't what
   * was `read` any more: then it throws and changes nothing. It never starts
   * Spam's 30 days, so that listing the inbox can't bring a deletion closer.
   */
  async repairCopies(reference: string, read: Records, copies: Copies): Promise<void> {
    await this.guarded(this.recordsGuard(reference, read), this.copyStatements(reference, copies, null));
  }

  /** Runs `writes` in one batch, unless `guard` inserts a 0: then it throws and changes nothing (0002_vocabulary.sql). */
  private async guarded(guard: D1PreparedStatement, writes: readonly D1PreparedStatement[]): Promise<void> {
    await this.db.batch([guard, ...writes, this.db.prepare("DELETE FROM write_guard")]);
  }

  /** Holds while the Message is there and both its records are what was `read`. */
  private recordsGuard(reference: string, read: Records): D1PreparedStatement {
    return this.db
      .prepare(`INSERT INTO write_guard (ok) SELECT EXISTS (SELECT 1 ${FROM_RECORDS} WHERE m.reference = ? AND t.record IS ? AND c.record IS ?)`)
      .bind(reference, read.triage, read.correction);
  }

  /** A Message's change record. */
  private changed(reference: string, tool: string, c: Change, by: By): D1PreparedStatement {
    return this.db
      .prepare("INSERT INTO changes (reference, tool, field, previous, next, minute, grant_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(reference, tool, c.field, c.previous, c.next, by.minute, by.grant);
  }

  /**
   * Stores the Correction, its copies and what it changed, unless a record
   * isn't what was `read` any more: then it throws. `wasSpam`: what those
   * records said. If they didn't say Spam, a start beside a copy that did is
   * wrong and goes first, so it can't shorten the 30 days.
   */
  async setCorrection(reference: string, read: Records, wasSpam: boolean, correction: string, copies: Copies, changes: readonly Change[], by: By): Promise<void> {
    await this.guarded(this.recordsGuard(reference, read), [
      this.db.prepare("INSERT INTO corrections (reference, record) VALUES (?, ?) ON CONFLICT (reference) DO UPDATE SET record = excluded.record").bind(reference, correction),
      ...(wasSpam ? [] : [this.db.prepare("UPDATE messages SET spam_minute = NULL WHERE reference = ?").bind(reference)]),
      ...this.copyStatements(reference, copies, by.minute),
      ...changes.map((c) => this.changed(reference, TOOL_TRIAGE_SET, c, by)),
    ]);
  }

  /**
   * Sets a Message's state, unless it isn't `from` any more: then it throws.
   * Leaving handled keeps handled_minute, so the Message is never due sooner
   * than it was (D-448).
   */
  async setState(reference: string, from: string, to: State, by: By): Promise<void> {
    const db = this.db;
    await this.guarded(db.prepare("INSERT INTO write_guard (ok) SELECT EXISTS (SELECT 1 FROM messages WHERE reference = ? AND state = ?)").bind(reference, from), [
      db.prepare("UPDATE messages SET state = ?1, handled_minute = CASE ?1 WHEN 'handled' THEN ?2 ELSE handled_minute END WHERE reference = ?3").bind(to, by.minute, reference),
      this.changed(reference, TOOL_STATE_SET, { field: "state", previous: from, next: to }, by),
    ]);
  }

  /** Whom `reference` names, by the Mark set through it and by its Message, unless that is due. */
  async markTarget(reference: string, cutoffs: RetentionCutoffs): Promise<MarkTarget> {
    const row = await this.db
      .prepare(`SELECT (SELECT subject FROM senders WHERE reference = ?) AS subject, (SELECT m.stored FROM messages m WHERE m.reference = ? AND ${KEPT}) AS stored`)
      .bind(reference, reference, ...keptBy(cutoffs))
      .first<MarkTarget>();
    return row ?? { subject: null, stored: null };
  }

  /** What antiphon-core's `standing` needs to know of a verified sender (ANT-0004's facts). */
  async senderFacts(subject: string): Promise<SenderFacts> {
    const row = await this.db
      .prepare(
        "SELECT (SELECT mark FROM senders WHERE subject = ?1) AS mark, " +
          "EXISTS (SELECT 1 FROM messages WHERE sender_key = ?1 AND state = 'handled' AND priority <> 0) AS handled",
      )
      .bind(subject)
      .first<{ mark: MarkName | null; handled: number }>();
    return { mark: row?.mark ?? "none", handled: row?.handled === 1 };
  }

  /**
   * Sets a sender's Mark through `reference`, or takes it back, and records
   * the change. It throws unless the Mark is still `from` and `reference`
   * still names this sender.
   */
  async setMark(subject: string, reference: string, from: MarkName, to: MarkName, by: By): Promise<void> {
    const db = this.db;
    const guard = db
      .prepare(
        "INSERT INTO write_guard (ok) SELECT COALESCE((SELECT mark FROM senders WHERE subject = ?1), 'none') = ?2 AND " +
          "(EXISTS (SELECT 1 FROM messages WHERE reference = ?3 AND sender_key = ?1) OR EXISTS (SELECT 1 FROM senders WHERE reference = ?3 AND subject = ?1))",
      )
      .bind(subject, from, reference);
    const set =
      to === "none"
        ? db.prepare("DELETE FROM senders WHERE subject = ?").bind(subject)
        : db
            .prepare(
              "INSERT INTO senders (subject, mark, reference, marked_minute) VALUES (?, ?, ?, ?) " +
                "ON CONFLICT (subject) DO UPDATE SET mark = excluded.mark, reference = excluded.reference, marked_minute = excluded.marked_minute",
            )
            .bind(subject, to, reference, by.minute);
    await this.guarded(guard, [
      set,
      db.prepare("INSERT INTO mark_changes (sender_key, previous, next, minute, grant_id) VALUES (?, ?, ?, ?, ?)").bind(subject, from, to, by.minute, by.grant),
    ]);
  }

  /**
   * The most recent sends whose sender key is `senderKey` (at most
   * MY_MESSAGES_LIMIT), newest first (by minute, then by the order they were
   * stored), within the shortest time anything is kept, so that a Message
   * missing early never says it was judged Spam (D-447): their Messages,
   * each checked again by antiphon-core, and what was dropped while they were Blocked, whatever their Mark is now, so that
   * the list never says there was a block (D-444).
   */
  async messagesOf(senderKey: string, cutoffs: RetentionCutoffs): Promise<MineRow[]> {
    const { results } = await this.db
      .prepare(
        "SELECT reference, stored, state, arrived_minute FROM (" +
          "SELECT reference, stored, state, arrived_minute, 0 AS dropped, rowid AS place FROM messages WHERE sender_key = ?1 AND arrived_minute >= ?3 " +
          "UNION ALL SELECT reference, NULL, 'received', arrived_minute, 1, rowid FROM blocked_sends WHERE sender_key = ?1 AND arrived_minute >= ?3" +
          ") ORDER BY arrived_minute DESC, dropped DESC, place DESC LIMIT ?2",
      )
      .bind(senderKey, MY_MESSAGES_LIMIT, cutoffs.spam)
      .all<MineRow>();
    return results;
  }

  // The purge's statements (ANT-0007). Each deletes at most `batch` rows whose
  // own columns say they are due now, and answers how many. What belongs to a
  // Message goes with it by foreign key, and isn't counted.

  private async take(sql: string, ...values: readonly unknown[]): Promise<number> {
    const { results } = await this.db.prepare(`${sql} RETURNING 1 AS one`).bind(...values).all();
    return results.length;
  }

  /** The Messages whose copies say they have been Spam long enough, in the table's order. */
  async dueSpam(cutoffs: RetentionCutoffs, batch: number): Promise<DueSpam[]> {
    const { results } = await this.db
      .prepare(`SELECT m.rowid AS "row", m.reference, m.stored, t.record AS triage, c.record AS correction ${FROM_RECORDS} WHERE ${DUE_SPAM} ORDER BY m.rowid LIMIT ?`)
      .bind(cutoffs.spam, batch)
      .all<DueSpam>();
    return results;
  }

  /** Deletes what is still due as Spam up to the row `last`: past it nobody has checked the copies against the records. */
  async deleteSpam(cutoffs: RetentionCutoffs, last: number): Promise<number> {
    return this.take(`DELETE FROM messages AS m WHERE ${DUE_SPAM} AND m.rowid <= ?`, cutoffs.spam, last);
  }

  async deleteHandled(cutoffs: RetentionCutoffs, batch: number): Promise<number> {
    return this.take(`DELETE FROM messages WHERE rowid IN (SELECT m.rowid FROM messages m WHERE ${DUE_HANDLED} ORDER BY m.rowid LIMIT ?)`, cutoffs.handled, batch);
  }

  async deleteUnhandled(cutoffs: RetentionCutoffs, batch: number): Promise<number> {
    return this.take(`DELETE FROM messages WHERE rowid IN (SELECT m.rowid FROM messages m WHERE ${DUE_UNHANDLED} ORDER BY m.rowid LIMIT ?)`, cutoffs.unhandled, cutoffs.handled, batch);
  }

  /** Empties the hash of what a Blocked sender sent before the minute `since`, when no repeat is looked for any more. */
  async emptyDuplicateKeys(since: number, batch: number): Promise<number> {
    return this.take(
      "UPDATE blocked_sends SET duplicate_key = NULL WHERE rowid IN (SELECT rowid FROM blocked_sends WHERE duplicate_key IS NOT NULL AND arrived_minute < ? ORDER BY rowid LIMIT ?)",
      since,
      batch,
    );
  }

  async deleteBlockedSends(cutoffs: RetentionCutoffs, batch: number): Promise<number> {
    return this.take("DELETE FROM blocked_sends WHERE rowid IN (SELECT rowid FROM blocked_sends WHERE arrived_minute < ? ORDER BY rowid LIMIT ?)", cutoffs.spam, batch);
  }

  /** Records of changed Marks are kept as long as a Message that isn't handled: a year (D-448). */
  async deleteMarkChanges(cutoffs: RetentionCutoffs, batch: number): Promise<number> {
    return this.take("DELETE FROM mark_changes WHERE id IN (SELECT id FROM mark_changes WHERE minute < ? ORDER BY id LIMIT ?)", cutoffs.unhandled, batch);
  }

  /** Deletes the send counts whose window began before `day`, the second today began: their day has ended. */
  async deleteCounts(day: number, batch: number): Promise<number> {
    return this.take("DELETE FROM counts WHERE rowid IN (SELECT rowid FROM counts WHERE window_start < ? ORDER BY rowid LIMIT ?)", day, batch);
  }
}
