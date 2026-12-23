// FUG-0002 measurement (Approach 8): the median and mean time of 1,000
// acceptResponse and moderate calls in the Workers pool. Printed for the PR
// notes; there is no budget in the repo. workerd coarsens timers, so the
// numbers are a rough guide.
import { acceptResponse, moderate, moderationGate } from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import { CHAT_SENDER, CONSTRUCTIVE, FIRST_POST, OPEN_FACTS, SAFE, VERIFIED_KEY, responseText } from "./fixtures/fugue";
import { value, world } from "./helpers";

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
  it("of acceptResponse and of moderationGate then moderate all answer", async () => {
    const w = await world();
    const text = responseText("A thought about the post.");
    const accept: number[] = [];
    const mod: number[] = [];
    for (let i = 0; i < 1000; i++) {
      let t = performance.now();
      value(acceptResponse(w.index, "first-post", FIRST_POST, text, CHAT_SENDER, "chat_send_card", w.keys, w.config));
      accept.push(performance.now() - t);
      t = performance.now();
      const g = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
      expect(value(moderate(g, VERIFIED_KEY, SAFE, CONSTRUCTIVE)).disposition).toBe("collected");
      mod.push(performance.now() - t);
    }
    console.log(`TIMING acceptResponse ${stats(accept)}; moderationGate+moderate ${stats(mod)}`);
  }, LIMIT_MS);
});
