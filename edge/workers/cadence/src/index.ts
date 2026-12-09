// Cadence, the Gateway (CAD-0002): the MCP endpoint at /mcp. It lists the
// Tools a token's Scopes allow and calls Motifs over service bindings with
// short-lived signed claims (D-02, D-04, D-24). Its TokenAuthority comes
// from the environment (shell/authority.ts): staging's Access authority,
// none in production until FER-0004 (every request there answers 503).
import { authorityFor } from "./shell/authority.ts";
import { type Cadence, createCadence } from "./shell/mcp.ts";

const instances = new WeakMap<object, Cadence>();

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    let cadence = instances.get(env);
    if (cadence === undefined) {
      cadence = createCadence({ authority: authorityFor(env.POLYPHONY_ENVIRONMENT) });
      instances.set(env, cadence);
    }
    return cadence.fetch(request, env);
  },
};
