// The local manual check's entry point (CAD-0002): Cadence with the
// testkit's TokenAuthority, for `pnpm run dev` only. Never deployed: the
// deploy builds src/index.ts, and Oxlint refuses the testkit in src/.
// Bearer tokens are testkit tokens (`testToken("owner")` and so on).
import { testAuthority } from "@polyphony/testkit/authority";
import worker from "../../src/index.ts";
import { type WaitUntil, createCadence } from "../../src/shell/mcp.ts";

// The registry Cadence routes from (CAD-0007), and its probe run on /__scheduled.
export { MotifRegistry } from "../../src/index.ts";

export const DEV_GRANTS = {
  owner: { scopes: "echo:read" },
  none: { scopes: "" },
} as const;

const cadence = createCadence({ authority: testAuthority(DEV_GRANTS) });

export default {
  fetch(request: Request, env: Record<string, unknown>, ctx: WaitUntil): Promise<Response> {
    return cadence.fetch(request, env, ctx);
  },
  scheduled: worker.scheduled,
};
