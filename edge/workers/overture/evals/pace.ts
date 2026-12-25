// Keeps a live run under the calls a minute that Workers AI allows a model.
// A refused call would count against the model it measures.
import { setTimeout as sleep } from "node:timers/promises";
import type { Ai } from "../src/shell/chat/converse.ts";

export interface Clock {
  readonly now: () => number;
  readonly wait: (ms: number, stop: AbortSignal) => Promise<unknown>;
}
const CLOCK: Clock = { now: () => performance.now(), wait: (ms, signal) => sleep(ms, undefined, { signal }) };

/** A tenth more than the limit asks for, because Workers AI counts by its own clock. */
const SPARE = 1.1;

/** `ai`, with calls to each model named in `perMinute` spread evenly under its limit. A wait ends at once when `stop` fires. */
export function paced(ai: Ai, perMinute: ReadonlyMap<string, number>, stop: AbortSignal, clock: Clock = CLOCK): Ai {
  const next = new Map<string, number>();
  return {
    async run(model, input) {
      const limit = perMinute.get(model);
      if (limit !== undefined) {
        const now = clock.now();
        const start = Math.max(now, next.get(model) ?? now);
        next.set(model, start + (60_000 / limit) * SPARE);
        if (start > now) await clock.wait(start - now, stop);
      }
      return ai.run(model, input);
    },
  };
}
