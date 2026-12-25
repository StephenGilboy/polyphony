// Messages in the inbox as the tests need them (ANT-0006 PR 3): sent through
// the real pipeline, then given the records ANT-0004's Triage will write
// and antiphon.triage_set writes, made by antiphon-core itself.
import { type ModelWire, correct, inEffect, triage } from "@polyphony/antiphon";
import { copiesOf } from "../../src/domain/inbox.ts";
import { AntiphonStore, type D1Database } from "../../src/shell/storage.ts";
import { direct, envWith } from "./direct.ts";
import { DB, SAMPLE_VOCABULARY, body } from "./world.ts";

export const store = () => new AntiphonStore(DB as unknown as D1Database);
const LIMITS = JSON.stringify({ burst_per_minute: 1000, per_hour: 1000, per_day: 1000, global_per_day: 1000, duplicate_window_minutes: 60 });

/** A minute five days ago: Messages the tests give a time of their own count from it, so none is past its date (ANT-0007). */
export const RECENT = Math.floor(Date.now() / 60_000) - 5 * 1440;

let n = 0;
/** A made-up SubjectId, a new one each time. */
export function someone(): string {
  n++;
  return `${"S".repeat(36)}${String(n).padStart(6, "0")}A`;
}

type Suggestion = { priority: string; tags?: string[]; summary?: string; spam?: boolean };
export type Seed = {
  subject?: string;
  message?: Record<string, unknown>;
  suggestion?: Suggestion;
  correction?: Record<string, unknown>;
  minute?: number;
  state?: "received" | "read" | "handled";
  /** Leave the copies SQL sorts and filters by as `send` wrote them. */
  drifted?: true;
};

const one = async <T>(sql: string, ...v: unknown[]) => (await DB.prepare(sql).bind(...v).first<T>()) as T;

/** Sends a Message and gives it `s`'s records, time and state. Its reference. */
export async function seed(s: Seed = {}): Promise<string> {
  n++;
  const message = { category: "speaking", request: `A talk, number ${n}.`, name: `Sender ${n}`, event: "Example Conf", date: "2027-03-14", format: "online", ...s.message };
  const sent = await direct(envWith({ limits: LIMITS }), "antiphon.send", message, { subject: s.subject ?? someone() });
  const { reference } = body<{ reference: string }>(sent);
  if (s.minute !== undefined) await DB.prepare("UPDATE messages SET arrived_minute = ? WHERE reference = ?").bind(s.minute, reference).run();
  if (s.state !== undefined) await DB.prepare("UPDATE messages SET state = ? WHERE reference = ?").bind(s.state, reference).run();
  const { stored } = await one<{ stored: string }>("SELECT stored FROM messages WHERE reference = ?", reference);
  let record: string | null = null;
  let correction: string | null = null;
  if (s.suggestion !== undefined) {
    const output = JSON.stringify({ category: "speaking", spam: false, tags: [], summary: "A request for a talk", ...s.suggestion });
    const t = triage(SAMPLE_VOCABULARY, stored, { output } as ModelWire, { standing: "known", today: 20_000 }, '{"first_time_cap":"normal"}');
    if (!t.ok) throw new Error(`triage: ${t.error.type}`);
    record = t.value.stored_triage;
    await DB.prepare("INSERT INTO triage (reference, record) VALUES (?, ?)").bind(reference, record).run();
  }
  if (s.correction !== undefined) {
    const c = correct(SAMPLE_VOCABULARY, stored, null, JSON.stringify(s.correction));
    if (!c.ok) throw new Error(`correct: ${JSON.stringify(c.error)}`);
    correction = c.value.stored_correction;
    await DB.prepare("INSERT INTO corrections (reference, record) VALUES (?, ?)").bind(reference, correction).run();
  }
  if (s.drifted !== true && (record !== null || correction !== null)) {
    const now = inEffect(stored, record, correction);
    if (!now.ok) throw new Error(`in_effect: ${now.error.type}`);
    await store().repairCopies(reference, { triage: record, correction }, copiesOf(now.value));
  }
  return reference;
}

/** Marks `subject` through `reference`, as antiphon.sender_set does, at a chosen minute. */
export async function mark(subject: string, reference: string, value: "known" | "blocked", minute = 100): Promise<void> {
  await DB.prepare("INSERT INTO senders (subject, mark, reference, marked_minute) VALUES (?, ?, ?, ?)").bind(subject, value, reference, minute).run();
}

/** Every row of every table, to show that a call changed nothing. */
export async function everything(tables: readonly string[]): Promise<string> {
  const all: unknown[] = [];
  for (const t of tables) all.push(t, (await DB.prepare(`SELECT * FROM ${t} ORDER BY 1`).bind().all()).results);
  return JSON.stringify(all);
}
