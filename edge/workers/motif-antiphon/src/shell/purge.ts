// The purge (ANT-0007): once a day, deletes what antiphon-core's schedule
// says is due (D-99, D-448). Each step stands alone: one that fails is logged
// and the others still run. Every delete asks the database for rows before a
// cutoff, at most a batch at a time, so a run that stops halfway has deleted
// nothing that wasn't due, and the next one finishes it.
import { inEffect } from "@polyphony/antiphon";
import { logger } from "@polyphony/logging";
import { copiesOf } from "../domain/inbox.ts";
import { parseSendLimits } from "../domain/limits.ts";
import { MOTIF } from "../domain/manifest.ts";
import { isChanged } from "../domain/owner.ts";
import type { Env } from "./motif.ts";
import { SPAM_MINUTES, cutoffsAt } from "./retention.ts";
import { AntiphonStore, type DueSpam } from "./storage.ts";

/** The most rows one statement deletes, and a step in one run; what is left waits for the next run. */
const BATCH = 500;
const MOST = 5000;
/** Fewer for the step that reads whole Messages, to bound its memory. */
const SPAM_BATCH = 100;

/** One batch: how many rows it deleted, and whether there may be more. */
type Batch = { readonly deleted: number; readonly more: boolean };

/** What a step did. `drift`: a copy that wrongly said Spam was put right. */
type Tally = { deleted: number; drift: boolean };

/** Puts the row's copies right if its records say it isn't Spam. True when they did. */
async function notSpam(store: AntiphonStore, row: DueSpam): Promise<boolean> {
  const now = inEffect(row.stored, row.triage, row.correction);
  if (!now.ok) {
    // A record that can't be read goes by its column; a fault of the core says nothing about the record.
    if (now.error.type === "Internal") throw new Error("in_effect");
    return false;
  }
  if (now.value.priority.value === "spam") return false;
  try {
    await store.repairCopies(row.reference, row, copiesOf(now.value));
  } catch (e) {
    // Changed or gone since it was read: whoever changed it wrote the copies, and the delete asks again.
    if (!isChanged(e)) throw e;
  }
  return true;
}

/** Runs every step at `now` (seconds) and logs one line for each: retention_ran with its count, or retention_failed. */
export async function purge(env: Env, now: number): Promise<void> {
  const request_id = crypto.randomUUID();
  const log = logger({ worker: `motif-${MOTIF}`, environment: env.POLYPHONY_ENVIRONMENT, outcomes: ["retention_ran", "retention_failed"] });
  const store = new AntiphonStore(env.DB);
  let cutoffs: ReturnType<typeof cutoffsAt>;
  try {
    cutoffs = cutoffsAt(now);
  } catch {
    log.problem("retention_failed", { request_id, reason: "cutoffs" });
    return;
  }

  async function step(name: string, batch: (tally: Tally) => Promise<Batch>, size = BATCH): Promise<void> {
    const tally: Tally = { deleted: 0, drift: false };
    let failed = false;
    try {
      for (let taken = 0; taken < MOST; taken += size) {
        const { deleted, more } = await batch(tally);
        tally.deleted += deleted;
        if (!more) break;
      }
    } catch {
      failed = true;
    }
    const fields = { request_id, reason: tally.drift ? `${name}:inbox_drift` : name, count: tally.deleted };
    // At error level, so that the Worker errors alert tells the Owner.
    if (failed) log.problem("retention_failed", fields);
    else log.event("retention_ran", fields);
  }
  const full = (deleted: number): Batch => ({ deleted, more: deleted === BATCH });

  await step("spam", async (tally) => {
    const rows = await store.dueSpam(cutoffs, SPAM_BATCH);
    const last = rows.at(-1);
    if (last === undefined) return { deleted: 0, more: false };
    for (const row of rows) if (await notSpam(store, row)) tally.drift = true;
    return { deleted: await store.deleteSpam(cutoffs, last.row), more: rows.length === SPAM_BATCH };
  }, SPAM_BATCH);
  await step("handled", async () => full(await store.deleteHandled(cutoffs, BATCH)));
  await step("unhandled", async () => full(await store.deleteUnhandled(cutoffs, BATCH)));
  await step("blocked_send", async () => {
    // With no limits every send is refused, so no window needs the keys; they go with their rows.
    const limits = parseSendLimits(env.ANTIPHON_SEND_LIMITS, SPAM_MINUTES);
    const emptied = limits === null ? 0 : await store.emptyDuplicateKeys(Math.floor(now / 60) - limits.duplicate_window_minutes, BATCH);
    const deleted = await store.deleteBlockedSends(cutoffs, BATCH);
    return { deleted, more: deleted === BATCH || emptied === BATCH };
  });
  await step("mark_change", async () => full(await store.deleteMarkChanges(cutoffs, BATCH)));
  await step("count", async () => full(await store.deleteCounts(Math.floor(now / 86_400) * 86_400, BATCH)));
}
