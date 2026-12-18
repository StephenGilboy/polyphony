// Antiphon's storage (ANT-0003): D1 `DB` (migrations/). Every query is
// parameterised and every read has a LIMIT. Nothing here decides anything:
// every value read goes to antiphon-core (through @polyphony/antiphon),
// which checks it again.

// The parts of workerd's D1 binding Antiphon uses, declared here rather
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
/** The part of a Queue producer binding Antiphon uses. */
export interface Queue {
  send(body: unknown): Promise<unknown>;
}

/** One AntiphonStore per env object, never a module-level variable. */
export class AntiphonStore {
  constructor(private readonly db: D1Database) {}

  /** The Owner's current Vocabulary text, exactly as stored, or null when none is set (D-104). */
  async vocabulary(): Promise<string | null> {
    const row = await this.db.prepare("SELECT body FROM vocabulary WHERE id = 1 LIMIT 1").first<{ body: unknown }>();
    return row !== null && typeof row.body === "string" ? row.body : null;
  }
}
