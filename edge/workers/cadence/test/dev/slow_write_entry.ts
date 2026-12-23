// Cadence for test/node/held_write.test.ts (CAD-0013): the real pipeline and
// registry over the testkit's TokenAuthority, as test/dev/entry.ts, with the
// wait and the hold shortened so a real cut is seen in seconds. Never
// deployed: it lives under test/dev/, which no deploy builds.
import { testAuthority } from "@polyphony/testkit/authority";
import worker from "../../src/index.ts";
import { type WaitUntil, createCadence } from "../../src/shell/mcp.ts";

export { MotifRegistry } from "../../src/index.ts";

/** Kept in step with the durations test/node/held_write.test.ts asks the Motif for. */
const cadence = createCadence({ authority: testAuthority({ all: { scopes: "echo:read" } }), motifTimeoutMs: 500, writeHoldMs: 3_000 });

export default {
  fetch(request: Request, env: Record<string, unknown>, ctx: WaitUntil): Promise<Response> {
    return cadence.fetch(request, env, ctx);
  },
  scheduled: worker.scheduled,
};
