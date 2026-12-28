// Repertoire's storage (REP-0003; curation REP-0005): D1 `DB` (migrations/). Every query is
// parameterised and every read has a LIMIT. Nothing here decides anything:
// what a row's Audience, state, text, Themes and links are comes from
// repertoire-core's index_row, and every Record read goes back to the core,
// which checks it again. Audience filters are the core's search_scope,
// bound as one JSON parameter (json_each), never compared here.

import type { AgentText, InUseWire, IndexRow, RepertoireConfig, SearchScope } from "@polyphony/repertoire";
import { MAX_DUPLICATES } from "../domain/curation.ts";
import type { Cap } from "../domain/propose.ts";
import { recordSql } from "../domain/record-sql.ts";

// The parts of workerd's D1 binding Repertoire uses, declared here rather
// than pulling in @cloudflare/workers-types.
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

/** What index_row gave for one stored Record: the binding's generated IndexRow. */
export type Indexed = IndexRow;

/**
 * The Audiences a load may return, from the core's search_scope: `"all"`
 * (the Owner: no filter) or the Audience words, bound as one JSON array.
 * The binding's generated type, never a copy.
 */
export type Audiences = SearchScope["audiences"];

/** The most incoming-link Records repertoire.read loads: 1 + 5 + 58 = MAX_RECORDS_PER_CALL (64). */
export const READ_INCOMING_CAP = 58;

/** The most hits one search page holds. */
export const SEARCH_PAGE = 8;

/** The most incoming-link Records loaded for each search hit: 8 + 8 * 5 + 8 * 2 = MAX_RECORDS_PER_CALL (64). */
export const SEARCH_INCOMING_CAP = 2;

/** The most Themes in use one call lists: the core's MAX_USED_THEMES, which refuses more. */
export const USED_THEMES_CAP = 512;

/** The most Source labels in use one call takes: the core's MAX_USED_LABELS, which refuses more. */
export const USED_LABELS_CAP = 512;

/** The most Evidence sites in use one call takes: the core's MAX_USED_SITES, which refuses more. */
export const USED_SITES_CAP = 512;

/** The host of an Evidence link in SQL: what is between `https://` and the first `/`, `?` or `#`. The core reads it again as a site. */
const LINK_HOST = "substr(k.link, 9, min(instr(substr(k.link, 9) || '/', '/'), instr(substr(k.link, 9) || '?', '?'), instr(substr(k.link, 9) || '#', '#')) - 1)";

/**
 * The two full-text tables, by the name the core's search_scope gives.
 * The SQL names one of these constants, never text from anywhere else.
 */
const SEARCH_TABLES = { public: "lesson_search_public", all: "lesson_search" } as const;
export type SearchTable = keyof typeof SEARCH_TABLES;

/** The Owner's four caps on what agents hand in, from the Library config the core checked (D-465). */
export type AgentCaps = NonNullable<RepertoireConfig["agent_caps"]>;

/** One search hit: a Lesson id and its stored Record. */
export type Hit = { readonly id: string; readonly record: string };

/** The "all Audiences" branch is taken only on the core's `"all"`; otherwise the words are one bound JSON parameter. */
function audienceParams(audiences: Audiences): [number, string] {
  return audiences === "all" ? [1, "[]"] : [0, JSON.stringify(audiences)];
}

const AUDIENCE_FILTER = "(?1 = 1 OR l.audience IN (SELECT value FROM json_each(?2)))";

/** The most agents' Proposals an import and a form are compared with: the core's MAX_AGENT_TEXTS, which refuses more. */
export const AGENT_TEXTS_CAP = 200;

/** A row an agent handed in, as the partial index proposals_from_agents spells it. Any word but the Owner's own is an agent's. */
const FROM_AGENT = "made_by <> 'import'";

/**
 * The Owner's open import that is, word for word, the one inside the Stored
 * Proposal bound as ?2: the core writes both, so the same Proposal is the
 * same JSON. The reference, client and day around it are not compared. An
 * agent's row is never the Owner's import, however alike (D-465).
 */
const SAME_OPEN_IMPORT = "state = 'open' AND made_by = 'import' AND json_extract(stored, '$.proposal') = json_extract(?2, '$.proposal')";

/**
 * An agent's open Proposal that is, word for word, the one inside the Stored
 * Proposal bound as `stored`, handed in through the same `grant`. Another
 * Grant's is never looked at, so nobody learns of it.
 */
const sameOpenHandIn = (grant: "?1" | "?3", stored: "?2" | "?4") => `state = 'open' AND ${FROM_AGENT} AND grant_id = ${grant} AND json_extract(stored, '$.proposal') = json_extract(${stored}, '$.proposal')`;

const AGENTS_OPEN = `(SELECT count(*) FROM proposals WHERE state = 'open' AND ${FROM_AGENT})`;
const ALL_OPEN = "(SELECT count(*) FROM proposals WHERE state = 'open')";

/** What a call comes to when it starts, over the day's row. ?1 the day, ?2 to ?5 the caps on tries, private-term refusals, places and agents' open Proposals, ?6 the most open in all. */
const TAKES = `CASE WHEN tries >= ?2 THEN 'tries' WHEN private_refusals >= ?3 THEN 'closed' WHEN places >= ?4 THEN 'places' WHEN ${AGENTS_OPEN} >= ?5 THEN 'agents_open' WHEN ${ALL_OPEN} >= ?6 THEN 'open' ELSE 'taken' END`;

/** What a call with a place comes to at its end: the day's refusals first (a day with no row counts as used up). ?1 the day, ?2 the cap on refusals, ?3 the Grant, ?4 the Stored Proposal, ?5 and ?6 as above. */
const ENDS =
  "CASE WHEN COALESCE((SELECT private_refusals FROM propose_days WHERE day = ?1), ?2) >= ?2 THEN 'closed' " +
  `WHEN EXISTS (SELECT 1 FROM proposals WHERE ${sameOpenHandIn("?3", "?4")}) THEN 'repeat' WHEN ${AGENTS_OPEN} >= ?5 THEN 'agents_open' WHEN ${ALL_OPEN} >= ?6 THEN 'open' ELSE 'last' END`;

/** One RepertoireStore per env object, never a module-level variable. */
export class RepertoireStore {
  private readonly db: D1Database;

  // Written out, not as a parameter property: Node runs this file as it is (evals/, REP-0006) and strips types only.
  constructor(db: D1Database) {
    this.db = db;
  }

  /**
   * The stored Record of Lesson `id`, exactly as stored, when its Audience
   * is one `audiences` names; otherwise none, so a hidden Lesson is never
   * read (the core checks the Record's own Audience again).
   */
  async record(id: string, audiences: Audiences): Promise<string | undefined> {
    const [all, words] = audienceParams(audiences);
    const row = await this.db
      .prepare(`SELECT l.record AS record FROM lessons l WHERE l.id = ?3 AND ${AUDIENCE_FILTER} LIMIT 1`)
      .bind(all, words, id)
      .first<{ record: unknown }>();
    return row !== null && typeof row.record === "string" ? row.record : undefined;
  }

  /** The stored Records of `ids` whose Audience `audiences` names, each once, in no promised order. */
  async records(ids: readonly string[], audiences: Audiences): Promise<string[]> {
    if (ids.length === 0) return [];
    const [all, words] = audienceParams(audiences);
    const unique = [...new Set(ids)];
    const { results } = await this.db
      .prepare(`SELECT l.record AS record FROM lessons l WHERE l.id IN (SELECT value FROM json_each(?3)) AND ${AUDIENCE_FILTER} ORDER BY l.id LIMIT ?4`)
      .bind(all, words, JSON.stringify(unique), unique.length)
      .all<{ record: unknown }>();
    return results.flatMap((r) => (typeof r.record === "string" ? [r.record] : []));
  }

  /** The stored Records of `ids` in the order given; an id with no row is left out. For the Owner, who sees every Audience. */
  async recordsInOrder(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const { results } = await this.db
      .prepare("SELECT l.record AS record FROM json_each(?1) j JOIN lessons l ON l.id = j.value ORDER BY j.key LIMIT ?2")
      .bind(JSON.stringify(ids), ids.length)
      .all<{ record: unknown }>();
    return results.flatMap((r) => (typeof r.record === "string" ? [r.record] : []));
  }

  /**
   * The stored Records of the Lessons that supersede `id` and whose Audience
   * `audiences` names: the lowest `from_id`s first, at most `cap`. A hidden
   * linker is filtered out in SQL, before the cap, so it never takes a slot.
   */
  async linkers(id: string, audiences: Audiences, cap: number): Promise<string[]> {
    const [all, words] = audienceParams(audiences);
    const { results } = await this.db
      .prepare(
        "SELECT l.record AS record FROM links k JOIN lessons l ON l.id = k.from_id " +
          "WHERE k.to_id = ?3 AND (?1 = 1 OR k.from_audience IN (SELECT value FROM json_each(?2))) AND " +
          AUDIENCE_FILTER +
          " ORDER BY k.from_id LIMIT ?4",
      )
      .bind(all, words, id, cap)
      .all<{ record: unknown }>();
    return results.flatMap((r) => (typeof r.record === "string" ? [r.record] : []));
  }

  /**
   * One page of search hits: rows of the full-text `table` (the core's
   * choice) that `match` (the core's quoted MATCH string) finds, joined to
   * their `lessons` row by rowid (a full-text row with no Lesson is never a
   * hit), whose Audience `audiences` names and, given `themes`, that have
   * one of those Themes: both filters run before LIMIT, so hidden rows
   * never shorten or reorder the page. Best rank first, then id.
   */
  async search(table: SearchTable, match: string, audiences: Audiences, themes: readonly string[] | null): Promise<Hit[]> {
    const [all, words] = audienceParams(audiences);
    const name = SEARCH_TABLES[table];
    const { results } = await this.db
      .prepare(
        `SELECT l.id AS id, l.record AS record FROM ${name} s JOIN lessons l ON l.rowid = s.rowid ` +
          `WHERE ${name} MATCH ?3 AND ${AUDIENCE_FILTER} ` +
          "AND (?4 IS NULL OR l.id IN (SELECT t.id FROM lesson_themes t WHERE t.theme IN (SELECT value FROM json_each(?4)))) " +
          "ORDER BY s.rank, l.id LIMIT ?5",
      )
      .bind(all, words, match, themes === null ? null : JSON.stringify(themes), SEARCH_PAGE)
      .all<{ id: unknown; record: unknown }>();
    return results.flatMap((r) => (typeof r.id === "string" && typeof r.record === "string" ? [{ id: r.id, record: r.record }] : []));
  }

  /**
   * The Themes on published Lessons whose Audience `audiences` names, most
   * used first, then by name, at most USED_THEMES_CAP. Counted over those
   * Lessons only, so a hidden one changes neither the list nor its order. A
   * tombstone has no Theme rows. For a caller who isn't the Owner it starts
   * from the Audiences (`CROSS JOIN` keeps that order in SQLite) and never
   * reads a hidden Lesson's rows, so its time says nothing about them.
   */
  async usedThemes(audiences: Audiences): Promise<string[]> {
    const from =
      audiences === "all"
        ? "lesson_themes t JOIN lessons l ON l.id = t.id"
        : "(SELECT DISTINCT value FROM json_each(?2)) a CROSS JOIN lessons l ON l.audience = a.value CROSS JOIN lesson_themes t ON t.id = l.id";
    const { results } = await this.db
      .prepare(`SELECT t.theme AS theme FROM ${from} GROUP BY t.theme ORDER BY COUNT(*) DESC, t.theme LIMIT ?1`)
      .bind(USED_THEMES_CAP, ...(audiences === "all" ? [] : [JSON.stringify(audiences)]))
      .all<{ theme: unknown }>();
    return results.flatMap((r) => (typeof r.theme === "string" ? [r.theme] : []));
  }

  /**
   * The Source labels on published Lessons whose Audience `audiences` names
   * (a superseded one included), most used first, then by name, at most
   * USED_LABELS_CAP. The Audience filter is usedThemes': a hidden Lesson's
   * row is never read for a caller who isn't the Owner. The label is read
   * from each Lesson's stored Record, which is fine for hundreds of Lessons;
   * for thousands it needs a column of its own.
   */
  async usedLabels(audiences: Audiences): Promise<string[]> {
    const from = audiences === "all" ? "lessons l" : "(SELECT DISTINCT value FROM json_each(?2)) a CROSS JOIN lessons l ON l.audience = a.value";
    const { results } = await this.db
      .prepare(`SELECT json_extract(l.record, '$.text.source_label') AS label FROM ${from} WHERE l.state = 'published' GROUP BY label ORDER BY COUNT(*) DESC, label LIMIT ?1`)
      .bind(USED_LABELS_CAP, ...(audiences === "all" ? [] : [JSON.stringify(audiences)]))
      .all<{ label: unknown }>();
    return results.flatMap((r) => (typeof r.label === "string" ? [r.label] : []));
  }

  /**
   * The hosts that the Evidence links of published Lessons whose Audience
   * `audiences` names go to (a superseded one included), those on most
   * Lessons first, then by name, at most USED_SITES_CAP. The Audience filter
   * is usedThemes': a hidden Lesson's row is never read for a caller who
   * isn't the Owner. Read from each stored Record, as usedLabels.
   */
  async usedSites(audiences: Audiences): Promise<string[]> {
    const from = audiences === "all" ? "lessons l" : "(SELECT DISTINCT value FROM json_each(?2)) a CROSS JOIN lessons l ON l.audience = a.value";
    const links = `SELECT l.id AS id, json_extract(e.value, '$.link') AS link FROM ${from} CROSS JOIN json_each(l.record, '$.text.evidence') e WHERE l.state = 'published'`;
    const { results } = await this.db
      .prepare(`SELECT ${LINK_HOST} AS host FROM (${links}) k WHERE k.link IS NOT NULL GROUP BY host ORDER BY COUNT(DISTINCT k.id) DESC, host LIMIT ?1`)
      .bind(USED_SITES_CAP, ...(audiences === "all" ? [] : [JSON.stringify(audiences)]))
      .all<{ host: unknown }>();
    return results.flatMap((r) => (typeof r.host === "string" ? [r.host] : []));
  }

  /** The Themes, Source labels and Evidence sites on published Lessons whose Audience `audiences` names. */
  async inUse(audiences: Audiences): Promise<InUseWire> {
    return { themes: await this.usedThemes(audiences), labels: await this.usedLabels(audiences), sites: await this.usedSites(audiences) };
  }

  /** The same on public Lessons: what a form names a Theme or a Source label as "on no public Lesson yet" by. */
  async inPublic(): Promise<InUseWire> {
    return this.inUse(["public"]);
  }

  /**
   * Stores one Record and replaces every row it had: recordStatements'
   * statements run as one batch of their own. For tests only (staging's seed
   * sends recordSql's own pairs to D1's API, REP-0007); a curation Tool never
   * calls this, it splices recordStatements
   * into its own guarded batch (REP-0005 plan, round 3), so the guard and
   * the write are one transaction.
   */
  async storeRecord(record: string, indexed: Indexed): Promise<void> {
    await this.db.batch(recordStatements(this.db, record, indexed));
  }

  /**
   * Runs one guarded curation write: `statements` (one of them the guard,
   * an `INSERT INTO write_guard`) then `GUARD_END`, as one D1 batch,
   * one transaction. `changed` when the guard's CHECK failed, so nothing in
   * the batch was written; any other failure is thrown, so a D1 outage
   * never reads as "someone changed it".
   */
  async guarded(statements: readonly D1PreparedStatement[]): Promise<"done" | "changed"> {
    return (await this.guardedResults(statements)) === "changed" ? "changed" : "done";
  }

  /** `guarded`, answering D1's result for each statement instead of `done`. */
  private async guardedResults(statements: readonly D1PreparedStatement[]): Promise<unknown[] | "changed"> {
    try {
      return await this.db.batch([...statements, this.db.prepare(GUARD_END)]);
    } catch (e) {
      if (isGuardFailure(e)) return "changed";
      throw e;
    }
  }

  /**
   * The ids of up to three published Lessons closest to a Proposal: the core's MATCH
   * string (duplicate_words) against the full-text table of every Audience
   * (the caller is always the Owner), best rank first, then id. A tombstone
   * is in no full-text table, so it is never one.
   */
  async duplicates(match: string): Promise<string[]> {
    const { results } = await this.db
      .prepare("SELECT l.id AS id FROM lesson_search s JOIN lessons l ON l.rowid = s.rowid WHERE lesson_search MATCH ?1 ORDER BY s.rank, l.id LIMIT ?2")
      .bind(match, MAX_DUPLICATES)
      .all<{ id: unknown }>();
    return results.flatMap((r) => (typeof r.id === "string" ? [r.id] : []));
  }

  /** Up to `limit` open Proposals after `after` (or from the start) and from `firstDay` on (or any), in reference order: each one's stored bytes, who made it and the duplicate ids found at import. */
  async openProposals(after: string | null, limit: number, firstDay: string | null): Promise<ListedProposal[]> {
    const { results } = await this.db
      .prepare("SELECT reference, stored, made_by, duplicates FROM proposals WHERE state = 'open' AND (?1 IS NULL OR reference > ?1) AND (?3 IS NULL OR day >= ?3) ORDER BY reference LIMIT ?2")
      .bind(after, limit, firstDay)
      .all<{ reference: unknown; stored: unknown; made_by: unknown; duplicates: unknown }>();
    return results.flatMap((r) =>
      typeof r.reference === "string" && typeof r.stored === "string" && typeof r.made_by === "string" && typeof r.duplicates === "string"
        ? [{ reference: r.reference, stored: r.stored, madeBy: r.made_by, duplicates: r.duplicates }]
        : [],
    );
  }

  /** The stored bytes of open Proposal `reference` and who made it, as its row says; none when it is unknown, declined or approved. */
  async openProposal(reference: string): Promise<OpenProposal | undefined> {
    const row = await this.db.prepare("SELECT stored, made_by FROM proposals WHERE reference = ? AND state = 'open' LIMIT 1").bind(reference).first<{ stored: unknown; made_by: unknown }>();
    return row !== null && typeof row.stored === "string" && typeof row.made_by === "string" ? { stored: row.stored, madeBy: row.made_by } : undefined;
  }

  /** What an import and a form are compared with (D-465): the agents' newest AGENT_TEXTS_CAP Proposals, open or closed, that still have their text. */
  async agentsTexts(): Promise<AgentText[]> {
    const { results } = await this.db
      .prepare(
        "SELECT reference, json_extract(stored, '$.proposal.text.title') AS title, json_extract(stored, '$.proposal.text.what_we_learned') AS learned, json_extract(stored, '$.proposal.text.applies_when') AS applies " +
          `FROM proposals WHERE ${FROM_AGENT} AND json_extract(stored, '$.proposal') IS NOT NULL ORDER BY day DESC, rowid DESC LIMIT ?1`,
      )
      .bind(AGENT_TEXTS_CAP)
      .all<{ reference: string; title: string; learned: string; applies: string }>();
    return results.map((r): AgentText => [r.reference, r.title, r.learned, r.applies]);
  }

  /**
   * Why importProposals stored none of `rows`: for each one that isn't the
   * Owner's open import already, the agent's Proposal, open or closed, with
   * its title and the one with its What we learned (the newest of each).
   */
  async agentsMatches(rows: readonly NewProposal[]): Promise<AgentsMatch[]> {
    if (rows.length === 0) return [];
    const newest = (key: string, n: number) => `(SELECT reference FROM proposals WHERE ${FROM_AGENT} AND ${key} <> '' AND ${key} = ?${n} ORDER BY day DESC, rowid DESC LIMIT 1)`;
    const sql = `SELECT ${newest("title_key", 1)} AS title, ${newest("learned_key", 3)} AS learned WHERE NOT EXISTS (SELECT 1 FROM proposals WHERE ${SAME_OPEN_IMPORT})`;
    const answers = (await this.db.batch(rows.map((p) => this.db.prepare(sql).bind(p.titleKey, p.stored, p.learnedKey)))) as { results?: { title: string | null; learned: string | null }[] }[];
    return answers.flatMap(({ results }, i) => {
      const r = results?.[0];
      return r === undefined || (r.title === null && r.learned === null) ? [] : [{ index: i, title: r.title, learned: r.learned }];
    });
  }

  /**
   * Stores imported Proposals open, each with its log row, in one guarded
   * batch, so an import cut off part way stored nothing. One whose Proposal
   * is already open, whatever its reference, client and day, is neither
   * stored nor logged again, so a repeated import is safe (FU-881); looked
   * up inside the transaction, so two at once can't both store it. The
   * guards run last: when the batch stored anything, the open Proposals
   * stay within `maxOpen` (D-345), and no row it stored has the title or the
   * What we learned of an agent's Proposal (D-465). `changed` means one of
   * them didn't hold (`agentsMatches` says whether it was the second), and
   * nothing is stored or logged. Otherwise, for each row in order, the
   * reference its Proposal is open under: its own when this call stored it.
   */
  async importProposals(rows: readonly NewProposal[], maxOpen: number, who: LogWho): Promise<string[] | "changed"> {
    const db = this.db;
    const statements: D1PreparedStatement[] = [];
    for (const p of rows) {
      statements.push(
        db
          .prepare(
            "INSERT INTO proposals (reference, stored, security_change, duplicates, state, decline_reason, day, made_by, grant_id, title_key, learned_key) " +
              `SELECT ?1, ?2, ?3, ?4, 'open', NULL, ?5, 'import', ?6, ?7, ?8 WHERE NOT EXISTS (SELECT 1 FROM proposals WHERE ${SAME_OPEN_IMPORT})`,
          )
          .bind(p.reference, p.stored, p.securityChange ? 1 : 0, JSON.stringify(p.duplicates), p.day, who.grant, p.titleKey, p.learnedKey),
        db
          .prepare(
            "INSERT INTO curation_log (request, subject, grant_id, action, target, detail) " +
              "SELECT ?1, ?2, ?3, 'import', ?4, NULL WHERE EXISTS (SELECT 1 FROM proposals WHERE reference = ?4)",
          )
          .bind(who.request, who.subject, who.grant, p.reference),
      );
    }
    const references = JSON.stringify(rows.map((p) => p.reference));
    statements.push(
      db
        .prepare(
          "INSERT INTO write_guard (ok) SELECT NOT EXISTS (SELECT 1 FROM proposals p JOIN " +
            `(SELECT title_key, learned_key FROM proposals WHERE ${FROM_AGENT}) a ` +
            "ON (a.title_key <> '' AND a.title_key = p.title_key) OR (a.learned_key <> '' AND a.learned_key = p.learned_key) " +
            "WHERE p.reference IN (SELECT value FROM json_each(?1)))",
        )
        .bind(references),
      db
        .prepare(
          "INSERT INTO write_guard (ok) SELECT (SELECT count(*) FROM proposals WHERE state = 'open') <= ?1 " +
            "OR NOT EXISTS (SELECT 1 FROM proposals WHERE reference IN (SELECT value FROM json_each(?2)))",
        )
        .bind(maxOpen, references),
    );
    const from = statements.length;
    for (const p of rows) statements.push(db.prepare(`SELECT reference FROM proposals WHERE ${SAME_OPEN_IMPORT} ORDER BY rowid LIMIT 1`).bind(p.reference, p.stored));
    const results = await this.guardedResults(statements);
    if (results === "changed") return "changed";
    return rows.map((_, i) => {
      const reference = (results[from + i] as { results?: { reference?: unknown }[] } | undefined)?.results?.[0]?.reference;
      if (typeof reference !== "string") throw new Error("an imported Proposal is not open");
      return reference;
    });
  }

  /**
   * Counts one try at handing a Lesson in on `day`, and takes one of the
   * day's places for it if there is one and the queue has room, in one batch,
   * so that two calls at once can't both take the last (REP-0004). Which cap
   * was met, or `taken`. Once the tries or the private-term refusals are used
   * up nothing more is counted. Rows of earlier days go. A day before one
   * already counted gets no new row, so a clock that is behind can't start a
   * day again: `closed`.
   */
  async takePlace(day: string, caps: AgentCaps, maxOpen: number): Promise<Cap | "taken"> {
    const db = this.db;
    const bound = [day, caps.tries_per_day, caps.private_refusals_per_day, caps.proposals_per_day, caps.open_proposals, maxOpen];
    const results = (await db.batch([
      db.prepare("DELETE FROM propose_days WHERE day < ?1").bind(day),
      db.prepare("INSERT INTO propose_days (day) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM propose_days WHERE day >= ?1)").bind(day),
      db.prepare(`SELECT ${TAKES} AS took FROM propose_days WHERE day = ?1`).bind(...bound),
      db.prepare(`UPDATE propose_days SET tries = tries + 1, places = places + (${TAKES} = 'taken') WHERE day = ?1 AND ${TAKES} NOT IN ('tries', 'closed')`).bind(...bound),
    ])) as { results?: { took?: Cap | "taken" }[] }[];
    // No row: a later day has one. The last write (ENDS) is the second guard, since a day with no row counts as used up there too.
    return results[2]?.results?.[0]?.took ?? "closed";
  }

  /** Gives back the place of a call that named another fault, unless the day's private-term refusals are used up by now: then it is kept, and false. */
  async givePlaceBack(day: string, caps: AgentCaps): Promise<boolean> {
    const row = await this.db.prepare("UPDATE propose_days SET places = max(places - 1, 0) WHERE day = ?1 AND private_refusals < ?2 RETURNING day").bind(day, caps.private_refusals_per_day).first();
    return row !== null;
  }

  /** The agents' newest `limit` Proposals in every state, the last handed in first, and how many there are in all, in one read. */
  async handedIn(limit: number): Promise<{ readonly rows: HandedIn[]; readonly total: number }> {
    const { results } = await this.db
      .prepare(`SELECT stored, state, decline_reason, grant_id, count(*) OVER () AS total FROM proposals WHERE ${FROM_AGENT} ORDER BY day DESC, rowid DESC LIMIT ?1`)
      .bind(limit)
      .all<{ stored: string; state: string; decline_reason: string | null; grant_id: string | null; total: number }>();
    return { rows: results.map((r) => ({ stored: r.stored, state: r.state, declineReason: r.decline_reason, grant: r.grant_id })), total: results[0]?.total ?? 0 };
  }

  /** The reference that `grant`'s own open Proposal with these words has, if there is one. */
  async openHandIn(stored: string, grant: string): Promise<string | undefined> {
    const row = await this.db.prepare(`SELECT reference FROM proposals WHERE ${sameOpenHandIn("?1", "?2")} ORDER BY rowid LIMIT 1`).bind(grant, stored).first<{ reference: string }>();
    return row?.reference;
  }

  /**
   * The last write of a call that has a place and nothing else wrong with it,
   * in one batch: an agent's Proposal stored open, or, with `privateTerm`, one
   * more of the day's refusals counted and nothing stored. Both are judged by
   * the same words first, so an answer that isn't one of those two is the same
   * with a private term and without. `closed` when the day's refusals are used
   * up by now, which is what keeps calls sent at once from learning more than
   * calls one after another. A `repeat` of the Grant's own open Proposal gives
   * its place back. Any other keeps it.
   *
   * The row says `propose` itself, and is the record of who handed it in: the
   * Audit log's actions are the Owner's.
   */
  async handIn(p: NewProposal, privateTerm: boolean, caps: AgentCaps, maxOpen: number, who: LogWho): Promise<{ readonly end: "last" | Cap } | { readonly end: "repeat"; readonly reference: string }> {
    const db = this.db;
    const bound = [p.day, caps.private_refusals_per_day, who.grant, p.stored, caps.open_proposals, maxOpen];
    const last = privateTerm
      ? db.prepare(`UPDATE propose_days SET private_refusals = private_refusals + 1 WHERE day = ?1 AND ${ENDS} = 'last'`).bind(...bound)
      : db
          .prepare(
            "INSERT INTO proposals (reference, stored, security_change, duplicates, state, decline_reason, day, made_by, grant_id, title_key, learned_key) " +
              `SELECT ?7, ?4, ?8, ?9, 'open', NULL, ?1, 'propose', ?3, ?10, ?11 WHERE ${ENDS} = 'last'`,
          )
          .bind(...bound, p.reference, p.securityChange ? 1 : 0, JSON.stringify(p.duplicates), p.titleKey, p.learnedKey);
    const results = (await db.batch([
      db.prepare(`SELECT ${ENDS} AS ends, (SELECT reference FROM proposals WHERE ${sameOpenHandIn("?3", "?4")} ORDER BY rowid LIMIT 1) AS reference`).bind(...bound),
      // Before the row is stored: after it, every call would read as a repeat of its own.
      db.prepare(`UPDATE propose_days SET places = max(places - 1, 0) WHERE day = ?1 AND ${ENDS} = 'repeat'`).bind(...bound),
      last,
    ])) as { results?: { ends: "last" | "repeat" | Cap; reference: string | null }[] }[];
    const answer = results[0]?.results?.[0];
    if (answer === undefined) throw new Error("no answer to a hand-in");
    return answer.ends === "repeat" ? { end: "repeat", reference: answer.reference ?? "" } : { end: answer.ends };
  }

  /**
   * Declines open Proposal `reference` in one guarded batch: the guard is
   * that it is still open with exactly the `stored` bytes the Worker read,
   * then the state and reason, then the log row. With `emptied`, the core's
   * bytes for one turned down as not_shareable, they replace the stored text,
   * and its keys, its duplicates and every Approval request that names it go
   * too, answered ones included, since those rows hold the form's whole text
   * (D-465). `changed` when it was declined, approved or altered meanwhile:
   * nothing written or logged.
   */
  async declineProposal(reference: string, stored: string, reason: string, emptied: string | null, who: LogWho): Promise<"done" | "changed"> {
    const db = this.db;
    const emptying =
      emptied === null
        ? []
        : [
            db.prepare("UPDATE proposals SET stored = ?2, duplicates = '[]', title_key = '', learned_key = '' WHERE reference = ?1").bind(reference, emptied),
            db.prepare("DELETE FROM approval_requests WHERE instr(refs, ?1) > 0").bind(reference),
          ];
    return this.guarded([
      db.prepare("INSERT INTO write_guard (ok) SELECT count(*) FROM proposals WHERE reference = ?1 AND state = 'open' AND stored = ?2").bind(reference, stored),
      db.prepare("UPDATE proposals SET state = 'declined', decline_reason = ?2 WHERE reference = ?1").bind(reference, reason),
      ...emptying,
      logStatement(db, who, "decline", reference, reason),
    ]);
  }

  /**
   * Stores `record` (its index row `indexed`) in place of published Lesson
   * `id` in one guarded batch: the guard is that the Lesson is still
   * published with exactly the `read` bytes, then recordStatements, then
   * the log row. `changed` when it was withdrawn or rewritten meanwhile, so
   * a tombstone is never written over: nothing written or logged.
   */
  async rewriteLesson(id: string, read: string, record: string, indexed: Indexed, who: LogWho, action: "withdraw" | "audience_set", detail: string): Promise<"done" | "changed"> {
    const db = this.db;
    return this.guarded([
      db.prepare("INSERT INTO write_guard (ok) SELECT count(*) FROM lessons WHERE id = ?1 AND state = 'published' AND record = ?2").bind(id, read),
      ...recordStatements(db, record, indexed),
      logStatement(db, who, action, id, detail),
    ]);
  }

  /**
   * Opens one Approval request (REP-0005 PR 3): first deletes up to
   * `sweep` expired requests (the Worker has no cron), then stores the
   * handle bound to the Subject, Grant and Tool that asked, with what the
   * form showed (`refs`) and its expiry. Stored only if every Proposal in
   * `proposals` is still open and the Owner's own import, judged in the same
   * statement, so a form can't keep the text of one being turned down (D-465):
   * whether it was. Not a curation write: nothing is logged until an answer
   * publishes.
   */
  async openApprovalRequest(handle: string, who: LogWho, tool: string, refs: string, proposals: readonly string[], expires: number, now: number, sweep: number): Promise<boolean> {
    const db = this.db;
    const [, stored] = (await db.batch([
      db.prepare("DELETE FROM approval_requests WHERE handle IN (SELECT handle FROM approval_requests WHERE expires <= ?1 ORDER BY expires LIMIT ?2)").bind(now, sweep),
      db
        .prepare(
          "INSERT INTO approval_requests (handle, subject, grant_id, tool, refs, expires, used) SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0 " +
            "WHERE NOT EXISTS (SELECT 1 FROM json_each(?7) j WHERE NOT EXISTS (SELECT 1 FROM proposals WHERE reference = j.value AND state = 'open' AND made_by = 'import')) RETURNING handle",
        )
        .bind(handle, who.subject, who.grant, tool, refs, expires, JSON.stringify(proposals)),
    ])) as { results?: unknown[] }[];
    return stored?.results?.length === 1;
  }

  /**
   * Claims Approval request `handle` for this Subject, Grant and Tool: one
   * conditional UPDATE ... RETURNING, so of two retries at once only one
   * gets the row, and a request for anyone else is never spent. Its `refs`,
   * or none.
   */
  async claimApprovalRequest(handle: string, who: LogWho, tool: string, now: number): Promise<string | undefined> {
    const row = await this.db
      .prepare("UPDATE approval_requests SET used = 1 WHERE handle = ?1 AND used = 0 AND expires > ?2 AND subject = ?3 AND grant_id = ?4 AND tool = ?5 RETURNING refs")
      .bind(handle, now, who.subject, who.grant, tool)
      .first<{ refs: unknown }>();
    return row !== null && typeof row.refs === "string" ? row.refs : undefined;
  }

  /** Why `handle` could not be claimed, for the log only: unknown, used, expired, or issued to another Subject, Grant or Tool. */
  async unclaimedReason(handle: string, who: LogWho, tool: string, now: number): Promise<string> {
    const row = await this.db
      .prepare("SELECT subject, grant_id, tool, expires, used FROM approval_requests WHERE handle = ? LIMIT 1")
      .bind(handle)
      .first<{ subject: unknown; grant_id: unknown; tool: unknown; expires: unknown; used: unknown }>();
    if (row === null) return "handle_unknown";
    if (row.subject !== who.subject) return "handle_other_subject";
    if (row.grant_id !== who.grant) return "handle_other_grant";
    if (row.tool !== tool) return "handle_other_tool";
    if (row.used !== 0) return "handle_used";
    if (typeof row.expires !== "number" || row.expires <= now) return "handle_expired";
    return "handle_raced";
  }

  /**
   * Publishes open Proposal `reference` as `record` (its index row
   * `indexed`) in one guarded batch: the guard is that the Proposal is the
   * Owner's own import (the table refuses an agent's too, D-465), still
   * open with exactly the `stored` bytes the Worker read and hashed, then it
   * is marked approved, the Lesson stored and the approval logged. `changed`
   * when it was declined, approved or altered meanwhile: nothing written.
   */
  async approveProposal(reference: string, stored: string, record: string, indexed: Indexed, who: LogWho): Promise<"done" | "changed"> {
    const db = this.db;
    return this.guarded([
      db.prepare("INSERT INTO write_guard (ok) SELECT count(*) FROM proposals WHERE reference = ?1 AND state = 'open' AND made_by = 'import' AND stored = ?2").bind(reference, stored),
      db.prepare("UPDATE proposals SET state = 'approved' WHERE reference = ?1").bind(reference),
      ...recordStatements(db, record, indexed),
      logStatement(db, who, "approve", reference, indexed.id),
    ]);
  }
}

/** The statement every guarded batch ends with: the guard table is empty between batches. */
export const GUARD_END = "DELETE FROM write_guard";

/**
 * Whether `e` is a write_guard CHECK failure (the guard's named constraint
 * in D1's error text), and nothing else: a key clash or an outage is not.
 */
export function isGuardFailure(e: unknown): boolean {
  const texts: string[] = [];
  for (let x: unknown = e, depth = 0; x instanceof Error && depth < 4; x = x.cause, depth++) texts.push(x.message);
  return texts.some((t) => t.includes("CHECK constraint failed: write_guard_ok"));
}

/** An open Proposal: its stored bytes, and the word for who made it, from its row. */
export type OpenProposal = { readonly stored: string; readonly madeBy: string };

/** The same as listed, with its reference and the duplicate ids found at import (JSON text). */
export type ListedProposal = OpenProposal & { readonly reference: string; readonly duplicates: string };

/** A Proposal an agent handed in, as its row has it: its stored bytes, what became of it, and the Grant it came through. */
export type HandedIn = { readonly stored: string; readonly state: string; readonly declineReason: string | null; readonly grant: string | null };

/** One Proposal of an import by its place (from 0), and the references of the agents' Proposals with its title and its What we learned. */
export type AgentsMatch = { readonly index: number; readonly title: string | null; readonly learned: string | null };

/** A Proposal to store open: the core's propose answer with its two keys, and the core-checked flag and duplicates. */
export type NewProposal = { readonly reference: string; readonly stored: string; readonly securityChange: boolean; readonly duplicates: readonly string[]; readonly day: string; readonly titleKey: string; readonly learnedKey: string };

/** Who a curation write is for, from the verified claims: the Subject, the Grant and the request id. */
export type LogWho = { readonly subject: string; readonly grant: string; readonly request: string };

export type CurationAction = "import" | "approve" | "decline" | "withdraw" | "audience_set";

/** One row of Repertoire's Audit log, for a write in the same batch. */
export function logStatement(db: D1Database, who: LogWho, action: CurationAction, target: string, detail: string | null): D1PreparedStatement {
  return db.prepare("INSERT INTO curation_log (request, subject, grant_id, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)").bind(who.request, who.subject, who.grant, action, target, detail);
}

/**
 * recordSql's statements, bound: what stores one Record and replaces every
 * row it had. Run as one batch, alone (storeRecord) or inside a guarded one.
 */
export function recordStatements(db: D1Database, record: string, indexed: Indexed): D1PreparedStatement[] {
  return recordSql(record, indexed).map(([sql, params]) => db.prepare(sql).bind(...params));
}
