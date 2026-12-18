// Cadence, the Gateway (CAD-0002): the MCP endpoint at /mcp. It lists the
// Tools a token's Scopes allow and calls Motifs over service bindings with
// short-lived signed claims (D-02, D-04, D-24). Its TokenAuthority comes
// from the environment (shell/authority.ts): Fermata over the FERMATA
// binding in staging and production (CAD-0003 PR 2, D-291).
// MotifRegistry is Cadence's own Durable Object (CAD-0006), declared in
// wrangler.jsonc's exports and bound as REGISTRY.
import { authorityFor } from "./shell/authority.ts";
import { type Cadence, type WaitUntil, createCadence } from "./shell/mcp.ts";

export { MotifRegistry } from "./shell/registry/durable_object.ts";
// Overture's chat door (OVT-0003, D-82): the chat model Scope set, the chat Subject and Grant, Lockdown on every call.
export { PublicChat } from "./shell/public_chat.ts";

const instances = new WeakMap<object, Cadence>();

export default {
  async fetch(request: Request, env: Record<string, unknown>, ctx: WaitUntil): Promise<Response> {
    let cadence = instances.get(env);
    if (cadence === undefined) {
      cadence = createCadence({ authority: authorityFor(env) });
      instances.set(env, cadence);
    }
    return cadence.fetch(request, env, ctx);
  },
};
