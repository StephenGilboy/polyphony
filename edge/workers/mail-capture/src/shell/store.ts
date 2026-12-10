// The capture store (INFRA-0007, D-280): one SQLite-backed Durable Object,
// one fixed instance. It holds only the staging links kept from accepted
// mail and when each message arrived. `put` refuses once MAX_STORED
// messages are held; `take` reads and deletes in one transaction (read
// once); the alarm deletes everything older than RETENTION_MS, read or
// not, and re-arms for the next message. Nothing here logs a link.
import { DurableObject } from "cloudflare:workers";
import { MAX_STORED, RETENTION_MS } from "../domain/limits.ts";

/** One stored message: when it arrived (ms since the epoch) and its links. */
export interface Captured {
  readonly receivedAt: number;
  readonly links: readonly string[];
}

export type PutResult = "stored" | "full";

/** The one instance's name: there is one store per environment. */
export const STORE_NAME = "capture";

export interface CaptureStoreStub {
  put(links: readonly string[], receivedAt: number): Promise<PutResult>;
  take(since: number, now: number): Promise<Captured[]>;
}
export interface CaptureStoreNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): CaptureStoreStub;
}

export function captureStore(ns: CaptureStoreNamespace): CaptureStoreStub {
  return ns.get(ns.idFromName(STORE_NAME));
}

type Row = { id: number; received_at: number; links: string };

export class CaptureStore extends DurableObject {
  private schema(): void {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS captured (id INTEGER PRIMARY KEY AUTOINCREMENT, received_at INTEGER NOT NULL, links TEXT NOT NULL)",
    );
  }

  /** Deletes what retention has passed; returns how many messages remain. */
  private sweep(now: number): number {
    this.ctx.storage.sql.exec("DELETE FROM captured WHERE received_at <= ?", now - RETENTION_MS);
    return this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM captured").one().n;
  }

  /** Arms the alarm for the oldest message's expiry, or clears it when none is left. */
  private async rearm(): Promise<void> {
    const oldest = this.ctx.storage.sql.exec<{ t: number | null }>("SELECT MIN(received_at) AS t FROM captured").one().t;
    if (oldest === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(oldest + RETENTION_MS);
  }

  async put(links: readonly string[], receivedAt: number): Promise<PutResult> {
    this.schema();
    const result = this.ctx.storage.transactionSync((): PutResult => {
      if (this.sweep(receivedAt) >= MAX_STORED) return "full";
      this.ctx.storage.sql.exec("INSERT INTO captured (received_at, links) VALUES (?, ?)", receivedAt, JSON.stringify(links));
      return "stored";
    });
    await this.rearm();
    return result;
  }

  async take(since: number, now: number): Promise<Captured[]> {
    this.schema();
    const rows = this.ctx.storage.transactionSync(() => {
      this.sweep(now);
      const found = this.ctx.storage.sql
        .exec<Row>("SELECT id, received_at, links FROM captured WHERE received_at >= ? ORDER BY received_at, id", since)
        .toArray();
      for (const r of found) this.ctx.storage.sql.exec("DELETE FROM captured WHERE id = ?", r.id);
      return found;
    });
    await this.rearm();
    return rows.map((r) => ({ receivedAt: r.received_at, links: JSON.parse(r.links) as string[] }));
  }

  async alarm(): Promise<void> {
    this.schema();
    this.sweep(Date.now());
    await this.rearm();
  }
}
