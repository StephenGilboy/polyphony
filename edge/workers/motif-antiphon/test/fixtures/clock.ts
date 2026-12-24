// The clock, held still for the tests of time windows (FU-1010).
import { afterEach, beforeEach, vi } from "vitest";

/**
 * Holds the clock at the time the calling file loaded, in each of its tests,
 * and answers that time in milliseconds. The send limits count by the clock's
 * hour and day and the purge goes by its day, so without this a test that
 * fills a limit, or places a Message on a day, fails when the hour or the day
 * ends while it runs. vi.setSystemTime moves the held clock.
 */
export function holdClock(): number {
  const now = Date.now();
  beforeEach(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());
  return now;
}
