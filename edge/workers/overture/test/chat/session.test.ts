// OVT-0005 PR 1: POST /chat/session. Acceptance 1 (the cookie), the fail
// closed config line, and security 1 to 4, 6, 17, 18 and 25 (origin and
// content type, forged or expired cookies, replayed tokens, wrong host or
// action, IPv6 /64s, logs, the IP limit before siteverify, siteverify
// failing). Siteverify is a fake (D-27); ChatGuard and the limit are real
// unless a test swaps one.
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { refusal } from "../../src/domain/chat/answers.ts";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { SESSION_COOKIE } from "../../src/domain/chat/session.ts";
import { chatKeys, mac } from "../../src/shell/chat/keys.ts";
import { readSession } from "../../src/shell/chat/session.ts";
import { siteverifyWith } from "../../src/shell/chat/siteverify.ts";
import { SECURITY_HEADERS, captured, envWith, get } from "../helpers.ts";
import { NOW, ORIGIN, chatRequest, deps, fakeVerify, post, redeemed, startWith, uniqueToken } from "./helpers.ts";

const config = (() => {
  const r = parseChatConfig(workerEnv as Record<string, unknown>, ORIGIN);
  if (!r.ok) throw new Error(`local chat config: ${r.keys.join(",")}`);
  return r.chat;
})();

const cookieValue = (r: Response) => /^__Host-overture-chat=([^;]+);/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? "";
const withCookie = (value: string) => new Request(`${ORIGIN}/chat/turn`, { headers: { cookie: `${SESSION_COOKIE}=${value}` } });

async function refusedAs(r: Response, code: Parameters<typeof refusal>[0]): Promise<void> {
  expect(r.status).toBe(refusal(code).status);
  expect(await r.json()).toEqual(refusal(code).body);
  expect(r.headers.get("set-cookie")).toBeNull();
  expect(r.headers.get("cache-control")).toBe("no-store");
}

describe("given a visitor who passes Turnstile (acceptance 1)", () => {
  it("then Overture sets a __Host-overture-chat cookie, HttpOnly, Secure, SameSite=Strict, Path=/, holding a signed session id and expiry", async () => {
    const { verify, calls } = fakeVerify(true);
    const r = await startWith(uniqueToken(), deps(verify));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ expires_at: NOW + 1800 });
    expect(r.headers.get("set-cookie")).toMatch(/^__Host-overture-chat=v1\.[A-Za-z0-9_-]{22}\.1900001800\.[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=1800$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    for (const h of SECURITY_HEADERS) expect(r.headers.get(h), h).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.check).toEqual({ kind: "test-pair" });
    expect(calls[0]?.secret).toBe(config.secret);
    expect(await readSession(withCookie(cookieValue(r)), config, NOW + 1)).not.toBeNull();
  });

  it("then each session gets its own id", async () => {
    const { verify } = fakeVerify(true);
    const a = cookieValue(await startWith(uniqueToken(), deps(verify)));
    const b = cookieValue(await startWith(uniqueToken(), deps(verify)));
    expect(a.split(".")[1]).not.toBe(b.split(".")[1]);
  });
});

describe("security: given a forged, expired or tampered session cookie (security 2)", () => {
  async function good(): Promise<string> {
    return cookieValue(await startWith(uniqueToken(), deps(fakeVerify(true).verify)));
  }

  it("then a missing cookie is no session", async () => {
    expect(await readSession(new Request(`${ORIGIN}/chat/turn`), config, NOW)).toBeNull();
  });

  it("then an expired one is no session, and the session is never renewed", async () => {
    const v = await good();
    expect(await readSession(withCookie(v), config, NOW + 1799)).not.toBeNull();
    expect(await readSession(withCookie(v), config, NOW + 1800)).toBeNull();
  });

  it("then one with its expiry or id changed is no session", async () => {
    const [ver, id, expiry, tag] = (await good()).split(".") as [string, string, string, string];
    expect(await readSession(withCookie([ver, id, String(Number(expiry) + 3600), tag].join(".")), config, NOW)).toBeNull();
    const otherId = (id[0] === "A" ? "B" : "A") + id.slice(1);
    expect(await readSession(withCookie([ver, otherId, expiry, tag].join(".")), config, NOW)).toBeNull();
  });

  // FU-833: staging's tampered-cookie check flipped a mac ending "A" to "B",
  // the same 32 bytes to atob, and got 200. Each of the four spellings of a
  // real mac's last character decodes the same; only the issued one is read.
  it("security: then its mac spelled with the last character's unused bits set is no session", async () => {
    const v = await good();
    const last = v.at(-1) ?? "";
    const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const at = ALPHABET.indexOf(last);
    expect(at % 4).toBe(0);
    for (const low of [1, 2, 3]) {
      expect(await readSession(withCookie(`${v.slice(0, -1)}${ALPHABET[at + low]}`), config, NOW)).toBeNull();
    }
    expect(await readSession(withCookie(v), config, NOW)).not.toBeNull();
  });

  it("then one signed with another key, or with the ip key, is no session", async () => {
    const signed = `v1.${"A".repeat(22)}.${NOW + 1000}`;
    const other = await chatKeys(new TextEncoder().encode("another-session-key-of-32-bytes!!") as Uint8Array<ArrayBuffer>);
    expect(await readSession(withCookie(`${signed}.${await mac(other.cookie, signed)}`), config, NOW)).toBeNull();
    const ours = await chatKeys(config.sessionKey);
    expect(await readSession(withCookie(`${signed}.${await mac(ours.ip, signed)}`), config, NOW)).toBeNull();
    expect(await readSession(withCookie(`${signed}.${await mac(ours.cookie, signed)}`), config, NOW)).not.toBeNull();
  });
});

describe("security: given a valid Turnstile token replayed for a second session (security 3)", () => {
  it("then it is refused, whatever siteverify says, and recorded once", async () => {
    const { verify, calls } = fakeVerify(true);
    const token = uniqueToken();
    const before = await redeemed();
    expect((await startWith(token, deps(verify))).status).toBe(200);
    await refusedAs(await startWith(token, deps(verify)), "human");
    expect(calls).toHaveLength(2);
    expect(await redeemed()).toBe(before + 1);
  });

  it("then many replays at once let exactly one through", async () => {
    const { verify } = fakeVerify(true);
    const token = uniqueToken();
    const answers = await Promise.all(Array.from({ length: 12 }, () => startWith(token, deps(verify))));
    expect(answers.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("then the same token works again only after its 300-second life", async () => {
    const { verify } = fakeVerify(true);
    const token = uniqueToken();
    expect((await startWith(token, deps(verify, NOW + 10_000))).status).toBe(200);
    expect((await startWith(token, deps(verify, NOW + 10_299))).status).toBe(403);
    expect((await startWith(token, deps(verify, NOW + 10_300))).status).toBe(200);
  });
});

describe("security: given siteverify's answer (security 4, 25)", () => {
  const answering = (answer: unknown) => siteverifyWith(async () => new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } }));

  it.each([
    ["another hostname", { success: true, hostname: "evil.example" }],
    ["an action, which the test pair never has", { success: true, hostname: "example.com", action: "sign-in" }],
    ["a failure", { success: false, hostname: "example.com" }],
    ["an odd shape", ["ok"]],
  ])("then %s sets no session and records nothing", async (_label, answer) => {
    const before = await redeemed();
    await refusedAs(await startWith(uniqueToken(), deps(answering(answer))), "human");
    expect(await redeemed()).toBe(before);
  });

  it("then a passing answer for the test pair sets a session", async () => {
    expect((await startWith(uniqueToken(), deps(answering({ success: true, hostname: "example.com" })))).status).toBe(200);
  });

  it("then a timeout, a network error, a non-2xx or a body that isn't JSON sets no session", async () => {
    const hangs = siteverifyWith((r) => new Promise((_, reject) => r.signal.addEventListener("abort", () => reject(r.signal.reason))), 20);
    const throws = siteverifyWith(async () => {
      throw new TypeError("network");
    });
    const status = siteverifyWith(async () => new Response(JSON.stringify({ success: true, hostname: "example.com" }), { status: 500 }));
    const text = siteverifyWith(async () => new Response("<html>"));
    for (const verify of [hangs, throws, status, text]) await refusedAs(await startWith(uniqueToken(), deps(verify)), "human");
  });
});

describe("security: given many session requests from one address (security 18)", () => {
  function limiter(allow: boolean) {
    const keys: string[] = [];
    return { keys, binding: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: allow }) } };
  }

  it("then past the IP limit they are refused before siteverify, and nothing is recorded", async () => {
    const { verify, calls } = fakeVerify(true);
    const { binding } = limiter(false);
    const before = await redeemed();
    await refusedAs(await startWith(uniqueToken(), deps(verify), { env: envWith({ CHAT_IP_LIMIT: binding }) }), "limited");
    expect(calls).toHaveLength(0);
    expect(await redeemed()).toBe(before);
  });

  it("then a garbage token never reaches siteverify or writes to the Durable Object", async () => {
    const { verify, calls } = fakeVerify(true);
    const before = await redeemed();
    for (const body of ["{}", '{"turnstile":""}', `{"turnstile":"${"x".repeat(2049)}"}`, '{"turnstile":"t","x":1}', "[]", "not json", ""]) await refusedAs(await post("/chat/session", deps(verify), { body }), "human");
    expect(calls).toHaveLength(0);
    expect(await redeemed()).toBe(before);
  });

  it("then a failing siteverify writes nothing to the Durable Object", async () => {
    const before = await redeemed();
    await refusedAs(await startWith(uniqueToken(), deps(fakeVerify(false).verify)), "human");
    expect(await redeemed()).toBe(before);
  });

  it("then the limit's key is a MAC of the network, never the address, and one IPv6 /64 is one key (security 6)", async () => {
    const { keys, binding } = limiter(true);
    const env = envWith({ CHAT_IP_LIMIT: binding });
    const { verify } = fakeVerify(true);
    for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:ffff::9", "2001:db8:1:3::1", "192.0.2.10"]) await startWith(uniqueToken(), deps(verify), { env, headers: { "cf-connecting-ip": ip } });
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(3);
    for (const k of keys) {
      expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(k).not.toContain("2001");
      expect(k).not.toContain("192.0.2");
    }
  });
});

describe("security: given a request the page would never send (security 1)", () => {
  const { verify, calls } = fakeVerify(true);

  it.each([
    ["another origin", { headers: { origin: "https://evil.example" } }, 403],
    ["no origin", { headers: { origin: "" } }, 403],
    ["plain HTTP", { base: "http://example.com" }, 403],
    ["a form", { headers: { "content-type": "application/x-www-form-urlencoded" } }, 415],
    ["text", { headers: { "content-type": "text/plain" } }, 415],
    ["only a charset", { headers: { "content-type": "charset=utf-8" } }, 415],
    ["GET", { method: "GET" }, 405],
  ] as const)("then %s is refused with no detail before any check, logged as the gate's code word", async (_label, init, status) => {
    const { result: r, lines } = await captured(() => post("/chat/session", deps(verify), { body: JSON.stringify({ turnstile: uniqueToken() }), ...init }));
    expect(r.status).toBe(status);
    const word = status === 405 ? "gate:method" : status === 415 ? "gate:content-type" : "gate:origin";
    expect(lines.map((l) => JSON.parse(l) as { reason: unknown })).toEqual([expect.objectContaining({ outcome: "chat_session", reason: word, status })]);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(r.headers.get("cache-control")).toBe("no-store");
    if (status === 405) expect(r.headers.get("allow")).toBe("POST");
    expect(calls).toHaveLength(0);
  });

  it("then a body past the limit is refused as too long, whether or not it says its length", async () => {
    const big = JSON.stringify({ turnstile: "x".repeat(5000) });
    await refusedAs(await post("/chat/session", deps(verify), { body: big }), "too_long");
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    await refusedAs(await post("/chat/session", deps(verify), { body: stream }), "too_long");
    expect(calls).toHaveLength(0);
  });
});

describe("given the chat's config is missing or its stores fail (fail closed)", () => {
  it.each(["CHAT", "CHAT_TURNSTILE_SECRET", "OVERTURE_CHAT_SESSION_KEY", "CHAT_GUARD", "CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"])("then without %s the session route is unavailable and the pages still work", async (key) => {
    const env = envWith({ [key]: undefined });
    const { verify, calls } = fakeVerify(true);
    const { result, lines, errors } = await captured(() => startWith(uniqueToken(), deps(verify), { env }));
    await refusedAs(result, "unavailable");
    expect(errors).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain(key);
    // Logged as an event, not a problem: an unconfigured chat is expected on staging until OVT-0007.
    expect(lines.map((l) => (JSON.parse(l) as { outcome: unknown }).outcome)).toEqual(["chat_unavailable"]);
    expect((await get("/", { env })).status).toBe(200);
  });

  it("then an unreachable ChatGuard or limit makes it unavailable, not open", async () => {
    const throwing = { getByName: () => ({ redeem: async () => Promise.reject(new Error("down")) }) };
    await refusedAs(await startWith(uniqueToken(), deps(fakeVerify(true).verify), { env: envWith({ CHAT_GUARD: throwing }) }), "unavailable");
    const limitDown = { limit: async () => Promise.reject(new Error("down")) };
    await refusedAs(await startWith(uniqueToken(), deps(fakeVerify(true).verify), { env: envWith({ CHAT_IP_LIMIT: limitDown }) }), "unavailable");
  });
});

describe("security: given any log line (security 17)", () => {
  it("then it holds no token, cookie, address or secret", async () => {
    const token = uniqueToken();
    const { result, lines } = await captured(async () => {
      const ok = await startWith(token, deps(fakeVerify(true).verify), { headers: { "cf-connecting-ip": "198.51.100.77" } });
      await startWith(token, deps(fakeVerify(true).verify), { headers: { "cf-connecting-ip": "198.51.100.77" } });
      return ok;
    });
    const value = cookieValue(result);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const all = lines.join("\n");
    for (const s of [token, value, value.split(".")[1] ?? "x", "198.51.100.77", config.secret, String(workerEnv["OVERTURE_CHAT_SESSION_KEY"])]) expect(all).not.toContain(s);
    for (const l of lines) expect(JSON.parse(l)).toMatchObject({ worker: "overture", outcome: "chat_session" });
  });
});

describe("given the chat's paths", () => {
  it("then other /chat/ paths are still not found, and a POST to /chat itself (the page, OVT-0006) is refused", async () => {
    for (const path of ["/chat/", "/chat/sessions", "/chat/session/"]) expect((await post(path, deps(fakeVerify(true).verify), { body: "{}" })).status).toBe(404);
    expect((await post("/chat", deps(fakeVerify(true).verify), { body: "{}" })).status).toBe(405);
  });

  it("then a request built as the page sends it works end to end", async () => {
    const r = await startWith(uniqueToken(), deps(fakeVerify(true).verify), { headers: { "content-type": "application/json; charset=utf-8" } });
    expect(r.status).toBe(200);
    expect(chatRequest("/chat/session").headers.get("origin")).toBe(ORIGIN);
  });
});
