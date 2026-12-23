// A write's call, held to its end (CAD-0013, D-404). The platform cancels a
// Motif's work once Cadence's own execution ends, so a write Cadence stopped
// waiting for would be cut part way. holdWrite gives the call to waitUntil as
// it starts (a client that hangs up can't cut it either), until it ends or
// the claims that allowed it expire. When the held promise settles, nothing
// here keeps the Motif's work alive any more. What it can't bound: a Motif's
// own waitUntil, or a storage call already sent.
import type { WaitUntil } from "./mcp.ts";

/** How a write ended after Cadence stopped waiting: its answer (never logged itself), a throw, or cut at the bound. */
export type LateEnd = { readonly ended: "answered"; readonly text: string } | { readonly ended: "threw" } | { readonly ended: "cut" };

/** What a write is held with. */
export type Hold = {
  readonly execution: WaitUntil;
  /** How long to hold it from its start; until its claims expire when left out (tests shorten it). */
  readonly holdMs?: number | undefined;
  /** Told once how the write ended, only when Cadence had stopped waiting for it. */
  readonly late: (end: LateEnd) => void;
};

/**
 * Holds `call` for at most `forMs`, or until Cadence's own wait is over if
 * that is later: the request keeps the Motif's work alive that long anyway,
 * so a write is called cut only once both have passed. `stoppedWaiting`
 * settles when the wait ends: true for a timeout. The held promise never
 * rejects.
 */
export function holdWrite(call: Promise<string>, forMs: number, stoppedWaiting: Promise<boolean>, hold: Hold): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = call.then(
    (text): LateEnd => ({ ended: "answered", text }),
    (): LateEnd => ({ ended: "threw" }),
  );
  const bound = new Promise<LateEnd>((resolve) => {
    timer = setTimeout(() => resolve({ ended: "cut" }), Math.max(0, forMs));
  });
  const held = async () => {
    const end = await Promise.race([settled, bound]).finally(() => clearTimeout(timer));
    if (await stoppedWaiting) hold.late(end);
  };
  hold.execution.waitUntil(held().catch(() => undefined));
}
