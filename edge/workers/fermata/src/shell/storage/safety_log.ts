// What D1 holds that belongs in the safety log too (OPS-0005, D-398), for
// the run that adds what is missing. Forget me isn't here: its entry is
// written before anything is deleted, and nothing in D1 is needed for it.
import type { SafetyFact } from "../../domain/safety_log/entry.ts";
import { type D1Database, type Stored, failed, isTime, once, stored } from "./d1.ts";

/** The newest of each kind one run looks at: far more than an hour can add. */
const EACH_MAX = 200;

/** Every such fact made after that time, newest first within its kind. */
export function safetyFacts(db: D1Database, since: number): Promise<Stored<readonly SafetyFact[]>> {
  if (!isTime(since)) return Promise.resolve(failed("invalid"));
  return once(async () => {
    const [lockdown, spent, sets, authenticators] = (await db.batch([
      db.prepare("SELECT CAST(id AS TEXT) AS id, at, state FROM lockdown_events WHERE at > ?1 ORDER BY lockdown_events.id DESC LIMIT ?2").bind(since, EACH_MAX),
      db.prepare("SELECT spent_by AS id, spent_at AS at FROM owner_backup_codes WHERE spent_at > ?1 ORDER BY spent_at DESC LIMIT ?2").bind(since, EACH_MAX),
      db.prepare("SELECT set_id AS id, created_at AS at FROM owner_backup_sets WHERE created_at > ?1 ORDER BY created_at DESC LIMIT ?2").bind(since, EACH_MAX),
      db.prepare("SELECT enrolment_id AS id, confirmed_at AS at, replaces_fp AS replacesFp FROM owner_totp_enrolments WHERE confirmed_at > ?1 ORDER BY confirmed_at DESC LIMIT ?2").bind(since, EACH_MAX),
    ])) as [
      { results: { id: string; at: number; state: "on" | "off" }[] },
      { results: { id: string; at: number }[] },
      { results: { id: string; at: number }[] },
      { results: { id: string; at: number; replacesFp: string }[] },
    ];
    return stored(
      Object.freeze([
        ...lockdown.results.map((r): SafetyFact => ({ kind: "lockdown", at: r.at, id: r.id, state: r.state })),
        ...spent.results.map((r): SafetyFact => ({ kind: "backup-spent", at: r.at, id: r.id })),
        ...sets.results.map((r): SafetyFact => ({ kind: "backup-set", at: r.at, id: r.id })),
        ...authenticators.results.map((r): SafetyFact => ({ kind: "authenticator", at: r.at, id: r.id, replacesFp: r.replacesFp })),
      ]),
    );
  });
}
