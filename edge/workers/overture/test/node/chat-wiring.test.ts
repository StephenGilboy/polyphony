// OVT-0007 PR 3: Wrangler's own reading of the chat's wiring. Every level
// declares the same ChatGuard export and binding, both chat limits on
// namespaces of their own, and Cadence's PublicChat in its own environment;
// staging and production hold the limits' marker (the deploy fills the
// numbers from POLYPHONY_OVERTURE_CHAT, D-268) and {{overture-chat}}; only
// they bind Workers AI (D-387, D-13).
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

const dir = resolve(import.meta.dirname, "..", "..");
const read = (env?: string) => unstable_readConfig({ config: join(dir, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
const LEVELS = [
  ["local", undefined],
  ["staging", "staging"],
  ["production", "production"],
] as const;

describe("given wrangler.jsonc", () => {
  it.each(LEVELS)("then %s binds ChatGuard (sqlite), CHAT_IP_LIMIT, CHAT_SESSION_LIMIT and its own Cadence's PublicChat", (name, env) => {
    const c = read(env);
    expect(c.exports).toEqual({ ChatGuard: { type: "durable-object", storage: "sqlite" } });
    expect(c.durable_objects.bindings).toEqual([{ name: "CHAT_GUARD", class_name: "ChatGuard" }]);
    expect((c.ratelimits ?? []).map((r) => r.name)).toEqual(["CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"]);
    expect(c.services).toEqual([{ binding: "PUBLIC_CHAT", service: `polyphony-cadence-${name}`, entrypoint: "PublicChat" }]);
  });

  it.each(["staging", "production"])("then %s binds Workers AI as AI, holds {{overture-chat}} and the limits' unfilled marker", (env) => {
    const c = read(env);
    expect(c.ai).toEqual({ binding: "AI" });
    expect(c.vars["CHAT"]).toBe("{{overture-chat}}");
    for (const r of c.ratelimits ?? []) expect(r.simple, r.name).toEqual({ limit: 1, period: 60 });
  });

  it("then local binds no Workers AI and holds no CHAT (the tests bind a sample)", () => {
    const c = read();
    expect(c.ai).toBeUndefined();
    expect(c.vars["CHAT"]).toBeUndefined();
  });

  it("then no two levels share a chat limit's namespace (staging can't spend production's counters)", () => {
    const ids = LEVELS.flatMap(([, env]) => (read(env).ratelimits ?? []).map((r) => r.namespace_id));
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });
});
