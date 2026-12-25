// REP-0002 PR 5 measurement: the median and mean time of 1,000 lessons and
// propose calls in the Workers pool. Printed for the PR notes; there is no
// budget in the repo. workerd coarsens timers, so the numbers are a rough
// guide.
import { lessons, propose } from "@polyphony/repertoire";
import { describe, expect, it } from "vitest";
import { CHAT, CONFIG, CONTEXT, IDS, LOCAL, IN_USE, PROPOSAL, RECORDS, TODAY, value } from "./helpers";

function stats(times: number[]): string {
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return `median=${median.toFixed(3)}ms mean=${mean.toFixed(3)}ms`;
}

// A guard against a hang, not a budget: Vitest's default ran out on a machine
// busy with every other package's tests (FU-874).
const LIMIT_MS = 60_000;

describe("1,000 calls each", () => {
  it("of lessons and of propose all answer", () => {
    const read: number[] = [];
    const write: number[] = [];
    for (let i = 0; i < 1000; i++) {
      let t = performance.now();
      expect(value(lessons(CHAT, IDS, RECORDS, TODAY, LOCAL)).found.length).toBeGreaterThan(0);
      read.push(performance.now() - t);
      t = performance.now();
      value(propose(CONFIG, PROPOSAL, [], IN_USE, CONTEXT));
      write.push(performance.now() - t);
    }
    console.log(`TIMING lessons ${stats(read)}; propose ${stats(write)}`);
  }, LIMIT_MS);
});
