// ANT-0002 PR 4 measurement: the median and mean time of 1,000 acceptMessage
// and notify calls in the Workers pool. Printed for the PR notes; there is
// no budget in the repo. workerd coarsens timers, so the numbers are a
// rough guide.
import { acceptMessage, notify } from "@polyphony/antiphon";
import type { StateWire } from "@polyphony/antiphon";
import { describe, expect, it } from "vitest";
import { MESSAGE, NOTIFY, NOW, REFERENCE, STORED, STORED_TRIAGE, VERIFIED, VOCABULARY, value, wire } from "./helpers";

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
  it("of acceptMessage and of notify all answer", () => {
    const state = wire<StateWire>("notify high immediate", 4);
    const accept: number[] = [];
    const plan: number[] = [];
    for (let i = 0; i < 1000; i++) {
      let t = performance.now();
      value(acceptMessage(VOCABULARY, MESSAGE, VERIFIED));
      accept.push(performance.now() - t);
      t = performance.now();
      expect(value(notify(VOCABULARY, STORED, STORED_TRIAGE, REFERENCE, state, NOTIFY, NOW)).plan.reason).toBe("immediate");
      plan.push(performance.now() - t);
    }
    console.log(`TIMING acceptMessage ${stats(accept)}; notify ${stats(plan)}`);
  }, LIMIT_MS);
});
