// Last used, per isolate (CAD-0004 PR 3, D-09). Pure. A bounded map of when
// this isolate last reported each Grant, so a burst of calls makes one
// report. It only saves calls to Fermata: Fermata's write guard is what
// keeps D-09 across isolates.
import { lastUsedDue } from "@polyphony/counterpoint";

/** The most Grants one isolate remembers (a memory bound, not a limit number); the oldest is forgotten first. */
export const MAX_TRACKED_GRANTS = 10_000;

/** Whether a report for `grant` is due at `now` (Unix seconds); when it is, records `now` before the report goes out. */
export function reportDue(reported: Map<string, number>, grant: string, now: number): boolean {
  const due = lastUsedDue(reported.get(grant), now);
  if (!due.ok || !due.value) return false;
  // Re-inserting moves the Grant to the newest end, so eviction drops the least recently reported.
  reported.delete(grant);
  reported.set(grant, now);
  while (reported.size > MAX_TRACKED_GRANTS) {
    const oldest = reported.keys().next();
    if (oldest.done === true) break;
    reported.delete(oldest.value);
  }
  return true;
}
