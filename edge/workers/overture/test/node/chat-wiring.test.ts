// OVT-0005: Wrangler's own reading of the chat's wiring. No level of
// wrangler.jsonc wires the chat yet (every level declares the same
// bindings and exports; OVT-0007 adds them), and none binds Workers AI
// (D-13). The Worker still exports ChatGuard, which the tests' pool binds
// (test/chat/guard.test.ts).
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

const dir = resolve(import.meta.dirname, "..", "..");
const read = (env?: string) => unstable_readConfig({ config: join(dir, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });

describe("given wrangler.jsonc", () => {
  it.each([undefined, "staging", "production"])("then %s has no chat wiring and no Workers AI yet (OVT-0007)", (env) => {
    const c = read(env);
    expect(c.exports ?? {}).toEqual({});
    expect(c.durable_objects.bindings).toEqual([]);
    expect(c.ratelimits ?? []).toEqual([]);
    expect(c.vars["CHAT"]).toBeUndefined();
    expect(c.ai).toBeUndefined();
  });
});
