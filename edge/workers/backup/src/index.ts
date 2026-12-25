// The `backup` Worker (OPS-0005): a nightly cron and nothing else. It holds
// no key that opens a copy, and one that adds files at Backblaze (D-399);
// see src/shell/night.ts. Each alert is its own
// error-level line, which OPS-0004's alert emails the Owner.
import { logger } from "@polyphony/logging";
import { type BackupEnv, type Clock, runNight } from "./shell/night.ts";

const OUTCOMES = ["night_done", "copy_problem"] as const;

export const realClock: Clock = {
  now: () => Math.floor(Date.now() / 1000),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function createBackup(clock: Clock) {
  return {
    async scheduled(_controller: unknown, env: BackupEnv): Promise<void> {
      const log = logger({ worker: "backup", environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES });
      const request_id = crypto.randomUUID();
      try {
        const { copied, removed } = await runNight(env, clock, (reason) => log.problem("copy_problem", { request_id, reason }));
        log.event("night_done", { request_id, count: copied, reason: removed > 0 ? "removed_old_sets" : "removed_none" });
      } catch (e) {
        log.error(e, { request_id });
      }
    },
  };
}

export default createBackup(realClock);
