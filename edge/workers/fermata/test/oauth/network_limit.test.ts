// FU-727 (D-359): Fermata's public OAuth endpoints (/oauth/register,
// /oauth/token, /oauth/authorize) count each request against the
// OAUTH_NETWORK_LIMIT Rate Limiting binding, per endpoint and per network
// (D-268's grouping: IPv4 /24, IPv6 /56), keyed by a keyed hash, so neither
// the address nor its group reaches the binding or a log. Over the limit is
// 429 with a fixed Retry-After before anything is read, fetched or written;
// a missing or failing limiter is 503 (it never fails open).
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAUTH_PATHS } from "../../src/domain/oauth/index.ts";
import { NETWORK_LIMIT_RETRY_AFTER_SECONDS } from "../../src/domain/oauth/network_limit.ts";
import { captured } from "../helpers.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { type KvLike, fermataFor, registered, rows } from "./harness.ts";

freshStorePerTest();
afterEach(() => vi.unstubAllGlobals());

function limiter(answer: (key: string) => unknown) {
  const keys: string[] = [];
  return {
    keys,
    binding: {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return answer(key);
      },
    },
  };
}

async function grantKeys(kv: KvLike): Promise<string[]> {
  return (await kv.list({ prefix: "" })).keys.map((k) => k.name);
}

const from = (ip: string) => ({ "cf-connecting-ip": ip });

describe("security: per-network limits on the public OAuth endpoints (FU-727, D-359)", () => {
  it("given a network over the limit, when it registers a client, then 429 with Retry-After, and nothing is registered", async () => {
    const l = limiter(() => ({ success: false }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    const r = await f.client.register();
    expect(r.response.status).toBe(429);
    expect(r.response.headers.get("retry-after")).toBe(String(NETWORK_LIMIT_RETRY_AFTER_SECONDS));
    expect(await r.response.json()).toEqual({ error: "rate_limited" });
    expect(await grantKeys(f.kv)).toEqual([]);
    expect(l.keys).toHaveLength(1);
  });

  it("given a network over the limit, when it asks for a token or starts an authorization, then 429 and the library never runs", async () => {
    let over = false;
    const l = limiter(() => ({ success: !over }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    const before = await grantKeys(f.kv);
    over = true;
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(429);
    expect((await f.send(new Request(`${f.origin}${OAUTH_PATHS.authorize}?client_id=${encodeURIComponent(clientId)}`))).status).toBe(429);
    expect(await grantKeys(f.kv)).toEqual(before);
    expect((await rows("audit_log")).map((e) => e["event"])).toEqual(["granted"]);
  });

  it("given the limiter missing, throwing or answering oddly, then each endpoint answers 503 and does nothing (it never fails open)", async () => {
    for (const binding of [undefined, null, {}, { limit: async () => { throw new Error("down"); } }, { limit: async () => ({}) }, { limit: async () => ({ success: "yes" }) }]) {
      const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: binding } });
      const r = await f.client.register();
      expect(r.response.status, JSON.stringify(binding)).toBe(503);
      expect((await f.send(new Request(`${f.origin}${OAUTH_PATHS.token}`, { method: "POST" }))).status).toBe(503);
      expect(await grantKeys(f.kv)).toEqual([]);
    }
  });

  it("keys each endpoint and network apart, the same /24 or /56 together, and never sends the address or its group", async () => {
    const l = limiter(() => ({ success: true }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    const post = (path: string, ip: string) => f.send(new Request(`${f.origin}${path}`, { method: "POST", headers: { ...from(ip), "content-type": "application/json" }, body: "{}" }));
    await post(OAUTH_PATHS.register, "198.51.100.7");
    await post(OAUTH_PATHS.register, "198.51.100.200");
    await post(OAUTH_PATHS.register, "203.0.113.7");
    await post(OAUTH_PATHS.token, "198.51.100.7");
    await post(OAUTH_PATHS.register, "2001:db8:1:2a00::1");
    await post(OAUTH_PATHS.register, "2001:db8:1:2aff::2");
    const [a, b, c, d, e, g] = l.keys;
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(d).not.toBe(a);
    expect(e).toBe(g);
    expect(e).not.toBe(a);
    for (const k of l.keys) {
      expect(k).toMatch(/^[0-9a-f]{64}$/);
      for (const leak of ["198.51.100", "203.0.113", "2001:db8"]) expect(k.includes(leak)).toBe(false);
    }
  });

  it("given a refusal, then the log names the endpoint and never the address", async () => {
    const l = limiter(() => ({ success: false }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    const { lines } = await captured(() => f.send(new Request(`${f.origin}${OAUTH_PATHS.register}`, { method: "POST", headers: from("198.51.100.7"), body: "{}" })));
    expect(lines.some((x) => x.includes("oauth_network_limited") && x.includes("register"))).toBe(true);
    for (const x of lines) expect(x.includes("198.51.100")).toBe(false);
  });

  it("given the metadata, a Sign-in link or the Grants page, then the OAuth network limit is not asked", async () => {
    const l = limiter(() => ({ success: false }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    expect((await f.send(new Request(`${f.origin}${OAUTH_PATHS.metadata}`))).status).toBe(200);
    await f.send(new Request(`${f.origin}/oauth/link/x`));
    await f.send(new Request(`${f.origin}/oauth/grants`));
    expect(l.keys).toEqual([]);
  });

  it("given a whole flow under the limit, then it works and each step was counted", async () => {
    const l = limiter(() => ({ success: true }));
    const f = fermataFor({ over: { OAUTH_NETWORK_LIMIT: l.binding } });
    const clientId = await registered(f);
    const { tokens } = await f.client.signInAndRedeem(clientId);
    expect((await f.client.refresh(clientId, tokens.refresh_token ?? "")).status).toBe(200);
    expect(l.keys.length).toBeGreaterThanOrEqual(4);
  });
});
