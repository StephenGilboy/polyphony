// Cadence, the Gateway (CAD-0002): the MCP endpoint at /mcp. It lists the
// Tools a token's Scopes allow and calls Motifs over service bindings with
// short-lived signed claims (D-02, D-04, D-24). Its TokenAuthority comes
// from the environment (shell/authority.ts): Fermata over the FERMATA
// binding in staging and production (CAD-0003 PR 2, D-291).
// MotifRegistry is Cadence's own Durable Object (CAD-0006), declared in
// wrangler.jsonc's exports and bound as REGISTRY. scheduled() is its probe
// run (CAD-0006 PR 2): the Cron Trigger is the only way in, and no route
// runs it.
import { authorityFor } from "./shell/authority.ts";
import { type Cadence, type WaitUntil, createCadence } from "./shell/mcp.ts";
import { REGISTRY_OBJECT } from "./shell/registry/durable_object.ts";
import { type ProbeRegistry, probeRun } from "./shell/registry/probe.ts";
import { cadenceLog, logCadence } from "./shell/log.ts";

export { MotifRegistry } from "./shell/registry/durable_object.ts";
// Overture's chat door (OVT-0003, D-82): the chat model Scope set, the chat Subject and Grant, Lockdown on every call.
export { PublicChat } from "./shell/public_chat.ts";
// The Owner's own pages (CAD-0014, D-429): a closed list of calls for the signed-in Owner. No route, and no Worker binds it yet.
export { OwnerPageCalls } from "./shell/owner_page_calls.ts";
// The Owner's way to Disable or Enable a Motif (CAD-0008, D-433): no route, and no Worker binds it.
export { OwnerSwitch } from "./shell/owner_switch.ts";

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

  /** One probe run into this environment's one registry. Awaited, never through waitUntil, so a hung probe ends with the run. */
  async scheduled(_controller: unknown, env: Record<string, unknown>, _ctx: unknown): Promise<void> {
    const ns = env["REGISTRY"] as { getByName?: unknown } | undefined;
    if (ns === undefined || ns === null || typeof ns.getByName !== "function") {
      logCadence(cadenceLog(env), "registry_unavailable", "no_binding");
      return;
    }
    await probeRun(env, (ns as { getByName(name: string): ProbeRegistry }).getByName(REGISTRY_OBJECT));
  },
};
