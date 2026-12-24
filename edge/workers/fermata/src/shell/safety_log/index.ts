// The safety log (OPS-0005, D-398): an append-only record in Fermata's own
// R2 bucket of what a restore of an older copy must not undo. An entry is
// written before the D1 change it is about, and a change whose entry can't
// be written isn't made. Lockdown is the exception: the panic button never
// waits for R2, so its row comes first and its entry follows. The hourly
// run adds whatever is missing, a press from the terminal included.
import { REFILL_SECONDS, SAFETY_LOG_PREFIX, type SafetyFact, safetyBody, safetyKey } from "../../domain/safety_log/entry.ts";
import { type FermataLog, logFermata } from "../oauth/log.ts";
import { type D1Database, type Spend, safetyFacts } from "../storage/index.ts";

/** The parts of workerd's R2 binding the log uses, declared here rather than pulling in @cloudflare/workers-types. It never deletes. */
interface SafetyBucket {
  put(key: string, value: string): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ readonly objects: readonly { readonly key: string }[]; readonly truncated: boolean; readonly cursor?: string }>;
}

type Env = Readonly<Record<string, unknown>>;

const PUTS_AT_ONCE = 6;

/** Writes every fact; false, logged, when any of them couldn't be: the caller then makes no change. */
export async function record(env: Env, log: FermataLog, facts: readonly SafetyFact[]): Promise<boolean> {
  if (facts.length === 0) return true;
  try {
    // A binding that is missing throws here too: no log, no change.
    const bucket = env["SAFETY_LOG"] as SafetyBucket;
    for (let i = 0; i < facts.length; i += PUTS_AT_ONCE) await Promise.all(facts.slice(i, i + PUTS_AT_ONCE).map((f) => bucket.put(safetyKey(f), safetyBody(f))));
    return true;
  } catch {
    logFermata(log, "safety_log_failed");
    return false;
  }
}

/** What an Owner code's spend adds: a backup code's, and nothing for a TOTP step. */
export function spendFacts(spend: Spend, guessId: string): readonly SafetyFact[] {
  return "backup" in spend ? [{ kind: "backup-spent", at: spend.now, id: guessId }] : [];
}

/** Adds every fact D1 holds that the log lacks. Never throws; a failure is logged, and the next run tries again. */
export async function refill(env: Env, log: FermataLog, db: D1Database, now: number): Promise<void> {
  const facts = await safetyFacts(db, now - REFILL_SECONDS);
  if (!facts.ok) {
    logFermata(log, "safety_log_failed");
    return;
  }
  const there = new Set<string>();
  try {
    const bucket = env["SAFETY_LOG"] as SafetyBucket;
    for (const kind of new Set(facts.value.map((f) => f.kind))) {
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix: `${SAFETY_LOG_PREFIX}${kind}/`, ...(cursor === undefined ? {} : { cursor }) });
        for (const o of page.objects) there.add(o.key);
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor !== undefined);
    }
  } catch {
    logFermata(log, "safety_log_failed");
    return;
  }
  await record(env, log, facts.value.filter((f) => !there.has(safetyKey(f))));
}
