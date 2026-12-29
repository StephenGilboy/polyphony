// CAD-0002 security lines (D-35), in the staging project: Cadence with the
// testkit's TokenAuthority and Access team, Motifs over real service
// bindings. Attacker scenarios from development/review/abuse-cases.md.
import { TEST_ACCESS_AUD, accessAssertion, accessTestKey, serviceTokenClaims } from "@polyphony/testkit/access";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { OTHER_TEST_KEY, TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { MAX_REQUEST_BYTES } from "../src/domain/limits.ts";
import { authorityFor } from "../src/shell/authority.ts";
import { cadenceLog, newRequestLog, writeRequestLog } from "../src/shell/log.ts";
import { formMotif } from "./elicitation/form_motif.ts";
import { assertion, connect, freshEnv, harness, logsOf, modernCall, post, teamKey, URL_MCP } from "./helpers.ts";

type Counting = { callCount(): Promise<number> };
const counter = (env: Record<string, unknown>, name: string) => env[name] as Counting;

describe("security: a Motif sees only Cadence's signed claims", () => {
  it("forwards no client header: the Motif is called with (signed claims, Tool, arguments), the client's capabilities and two empty retry slots (CAD-0012), and nothing else", async () => {
    const env = freshEnv({ MOTIF_INSPECT: "TEST_INSPECTING" });
    const h = await harness(env);
    const client = await connect(h, "2026-07-28", "all", {
      "x-polyphony-claims": "scope-claims-v1.forged",
      "x-forwarded-for": "10.0.0.1",
      forwarded: "for=10.0.0.1",
      "x-subject": "someone-else",
    });
    const r = (await client.callTool({ name: "inspect.call", arguments: { text: "hi" } })) as { content: { text: string }[] };
    await client.close();
    const args = JSON.parse(r.content[0]?.text ?? "[]") as unknown[];
    expect(args).toHaveLength(6);
    expect(String(args[0]).startsWith(`scope-claims-v1.${TEST_KEY.kid}.`)).toBe(true);
    expect(args[1]).toBe("inspect.call");
    expect(args[2]).toBe(JSON.stringify({ text: "hi" }));
    expect(Object.keys(JSON.parse(String(args[3])) as object)).toEqual(["io.modelcontextprotocol/clientCapabilities"]);
    expect(args.slice(4)).toEqual([null, null]);
    expect(JSON.stringify(args)).not.toMatch(/forged|10\.0\.0\.1|someone-else|cadence-test/);
  });
});

describe("security: a token in the query string", () => {
  it("is refused with 400 before authentication, whatever its case, and the query is never read for credentials", async () => {
    const h = await harness();
    for (const q of ["access_token=abc", "ACCESS_TOKEN=abc", "x=1&Access_Token=abc"]) {
      const r = await post(h, modernCall("echo.say", { text: "x" }).body, { authorization: "" }, `${URL_MCP}?${q}`);
      expect(r.status, q).toBe(400);
    }
    expect(h.authority.calls).toHaveLength(0);
  });
});

describe("security: a body larger than Cadence's request bound", () => {
  it("is refused with 413 from its Content-Length, before authentication or parsing", async () => {
    const h = await harness();
    const big = "x".repeat(MAX_REQUEST_BYTES + 1);
    const r = await post(h, big, { "content-length": String(big.length) });
    expect(r.status).toBe(413);
    expect(h.authority.calls).toHaveLength(0);
  });

  it("is refused with 413 when it streams past the bound without a Content-Length", async () => {
    const h = await harness();
    const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent > MAX_REQUEST_BYTES) c.close();
        else {
          sent += chunk.byteLength;
          c.enqueue(chunk);
        }
      },
    });
    const headers = { "content-type": "application/json", authorization: `Bearer ${testToken("reader")}`, "cf-access-jwt-assertion": await assertion() };
    const r = await h.fetch(new Request(URL_MCP, { method: "POST", headers, body, duplex: "half" } as RequestInit));
    expect(r.status).toBe(413);
    expect(h.authority.calls).toHaveLength(0);
  });
});

describe("security: a Motif's internal detail", () => {
  it("never reaches the client, who gets a generic MCP error; the detail goes to the log", async () => {
    const env = freshEnv({ MOTIF_THROWING: "TEST_THROWING" });
    const h = await harness(env);
    const { result, lines, records } = await logsOf(async () => {
      const client = await connect(h, "2026-07-28", "all");
      const r = await client.callTool({ name: "throwing.fail", arguments: {} });
      await client.close();
      return r;
    });
    expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "The tool failed." }] });
    expect(JSON.stringify(result)).not.toContain("10.0.0.7");
    const line = records.find((r) => r.tool === "throwing.fail");
    expect(line).toMatchObject({ outcome: "motif_error", motif: "throwing" });
    // The Motif's error message is the client's and the Motif's business: no line holds it (OPS-0004 PR 4b).
    expect(line).not.toHaveProperty("detail");
    expect(lines.join("\n")).not.toContain("10.0.0.7");
  });
});

describe("security: what a Motif answers", () => {
  it.each([
    ["an error in its own words", { kind: "err", code: "internal", message: "answer-marker-5d20" }, "The tool failed."],
    ["refused arguments in its own words", { kind: "err", code: "invalid_arguments", message: "answer-marker-5d20" }, "Invalid arguments."],
    ["an image", { kind: "ok", content: [{ type: "image", data: "answer-marker-5d20", mimeType: "image/png" }] }, "The tool failed."],
    ["text beside a link to a resource", { kind: "ok", content: [{ type: "text", text: "hi" }, { type: "resource_link", uri: "https://answer-marker-5d20.example" }] }, "The tool failed."],
    ["no Contract answer at all", { note: "answer-marker-5d20" }, "The tool failed."],
  ])("given %s, then the client gets Cadence's fixed error and none of it", async (_, answer, text) => {
    const h = await harness(freshEnv({}, { MOTIF_ECHO: formMotif(JSON.stringify(answer)) }));
    const client = await connect(h, "2026-07-28", "all");
    const r = await client.callTool({ name: "echo.say", arguments: {} });
    await client.close();
    expect(r).toMatchObject({ isError: true, content: [{ type: "text", text }] });
    expect(JSON.stringify(r)).not.toContain("answer-marker-5d20");
  });
});

describe("security: a Motif that does not answer in time", () => {
  it("gets an error back to the client, and the request id is logged", async () => {
    const env = freshEnv({ MOTIF_HANGING: "TEST_HANGING" });
    const h = await harness(env, { motifTimeoutMs: 200 });
    const { result, records } = await logsOf(async () => {
      const client = await connect(h, "2026-07-28", "all");
      const r = await client.callTool({ name: "hanging.wait", arguments: {} });
      await client.close();
      return r;
    });
    expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "The tool failed." }] });
    const line = records.find((r) => r.tool === "hanging.wait");
    expect(line).toMatchObject({ outcome: "motif_timeout" });
    expect(String(line?.request_id)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("security: a token scoped to one Motif calling another Motif's Tool", () => {
  it("gets 403 insufficient_scope for a Public Scope, and that Motif is never contacted", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" });
    const h = await harness(env);
    const before = await counter(env, "MOTIF_ECHO").callCount();
    const call = modernCall("echo.say", { text: "x" });
    const r = await post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("other")}` });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(before);
  });

  it("gets the unknown-Tool error for a Private Scope, and that Motif is never contacted", async () => {
    const env = freshEnv({ MOTIF_VAULT: "TEST_RECORDING_PRIVATE" });
    const h = await harness(env);
    const before = await counter(env, "MOTIF_VAULT").callCount();
    const call = modernCall("vault.open");
    const r = await post(h, call.body, call.headers);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
    expect(await counter(env, "MOTIF_VAULT").callCount()).toBe(before);
  });
});

describe("security: an Origin that isn't this environment's", () => {
  it("is refused with 403 before any authentication", async () => {
    const h = await harness();
    for (const origin of ["https://evil.example", "http://polyphony.test", "null"]) {
      const r = await post(h, modernCall("echo.say").body, { origin });
      expect(r.status, origin).toBe(403);
    }
    expect(h.authority.calls).toHaveLength(0);
    const same = await post(h, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://polyphony.test" });
    expect(same.status).not.toBe(403);
  });
});

describe("security: staging's Access assertion (FU-152, B19)", () => {
  const now = () => Math.floor(Date.now() / 1000);

  async function refusedWith(token: string | null, options: Parameters<typeof harness>[1] = {}) {
    const h = await harness(freshEnv(), options);
    const headers: Record<string, string> = token === null ? {} : { "cf-access-jwt-assertion": token };
    const req = new Request(URL_MCP, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${testToken("reader")}`, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const { result, records } = await logsOf(() => h.fetch(req));
    expect(result.status).toBe(403);
    const body = await result.text();
    expect(body).not.toContain("echo.say");
    expect(body).toBe(JSON.stringify({ error: records.find((r) => r.request_id)?.reason }));
    expect(h.authority.calls).toHaveLength(0);
    return records;
  }

  it("refuses a request with no assertion", async () => {
    await refusedWith(null);
  });

  it("refuses a forged assertion (signed by another key under the team key's kid)", async () => {
    const forger = await accessTestKey("forger");
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now()), { signWith: forger }));
  });

  it("refuses an expired, wrong-audience or wrong-issuer assertion", async () => {
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now() - 3600)));
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now(), { aud: ["another-app"] })));
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now(), { iss: "https://another-team.example.test" })));
  });

  it("refuses an alg of none or HS256", async () => {
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now()), { header: { alg: "none" }, signature: new Uint8Array(256) }));
    await refusedWith(await accessAssertion(await teamKey(), serviceTokenClaims(now()), { header: { alg: "HS256" } }));
  });

  it("fails closed when the team's certs can't be fetched", async () => {
    await refusedWith(await assertion(), {
      fetchCerts: async () => {
        throw new Error("network down");
      },
    });
  });

  it("fetches the certs again for an unknown key at most once per interval", async () => {
    const h = await harness();
    const rotated = await accessTestKey("rotated");
    const req = async () =>
      h.fetch(
        new Request(URL_MCP, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${testToken("reader")}`, "cf-access-jwt-assertion": await accessAssertion(rotated, serviceTokenClaims(now())) },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      );
    expect((await req()).status).toBe(403);
    expect((await req()).status).toBe(403);
    expect(h.certFetches).toHaveLength(1);
  });

  it("admits a verified service token, and the TokenAuthority sees only the bearer token: Access never stands in for one (D-291)", async () => {
    const h = await harness();
    const r = await post(h, { jsonrpc: "2.0", id: 1, method: "ping" }, { "cf-access-client-id": "spoofed" });
    expect(r.status).toBe(200);
    expect(h.authority.calls).toEqual([{ authorization: `Bearer ${testToken("reader")}` }]);
    expect(TEST_ACCESS_AUD).toContain("testkit");
  });
});

describe("security: Cadence's claim keys", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["missing signing key", { CADENCE_SIGNING_KEY: undefined }],
    ["missing key set", { CADENCE_VERIFYING_KEYS: undefined }],
    ["a signing key that isn't the set's key", { CADENCE_SIGNING_KEY: JSON.stringify({ ...OTHER_TEST_KEY.jwk, kid: TEST_KEY.kid }) }],
    ["a signing key under a kid the set lacks", { CADENCE_SIGNING_KEY: JSON.stringify({ ...TEST_KEY.jwk, kid: "not-in-set" }) }],
    ["a key set holding a private member", { CADENCE_VERIFYING_KEYS: JSON.stringify({ keys: [{ ...TEST_KEY.jwk, kid: TEST_KEY.kid }] }) }],
  ];
  it.each(cases)("with %s, every request answers 503 and no Motif is called", async (_what, overrides) => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, overrides);
    const h = await harness(env);
    const before = await counter(env, "MOTIF_ECHO").callCount();
    const call = modernCall("echo.say", { text: "x" });
    expect((await post(h, call.body, call.headers)).status).toBe(503);
    expect((await post(h, { jsonrpc: "2.0", id: 2, method: "tools/list" })).status).toBe(503);
    expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(before);
  });
});

describe("security: the log", () => {
  it("never holds a token, the Access assertion, a CF-Access-* header, claims or Tool arguments", async () => {
    const env = freshEnv({ MOTIF_INSPECT: "TEST_INSPECTING", MOTIF_THROWING: "TEST_THROWING" });
    const h = await harness(env);
    const token = await assertion();
    const argText = "sentinel-argument-value";
    const { lines } = await logsOf(async () => {
      const client = await connect(h, "2026-07-28", "all", { "cf-access-jwt-assertion": token, "cf-access-client-id": "sentinel-client-id", "cf-access-client-secret": "sentinel-client-secret" });
      await client.callTool({ name: "inspect.call", arguments: { text: argText } });
      await client.callTool({ name: "throwing.fail", arguments: { text: argText } });
      await client.callTool({ name: "echo.nope", arguments: { text: argText } }).catch(() => undefined);
      await client.close();
      await post(h, modernCall("echo.say", { text: argText }).body, { authorization: `Bearer ${testToken("other")}` });
    });
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(3);
    for (const s of [testToken("all"), testToken("other"), token, token.split(".")[1] ?? "", "sentinel-client-id", "sentinel-client-secret", argText, "scope-claims-v1"]) {
      expect(all.includes(s), s.slice(0, 20)).toBe(false);
    }
  });
});

describe("security: Motif manifests Cadence refuses", () => {
  it("leaves out a Motif naming another Motif's Tools, and one claiming the reserved id cadence: the probe refused them, and no request reaches them (CAD-0007)", async () => {
    const env = freshEnv({ MOTIF_CROSS: "TEST_CROSS", MOTIF_CADENCE: "TEST_RESERVED", MOTIF_IMPOSTOR: "TEST_RESERVED" });
    const h = await harness(env);
    const { records } = await logsOf(async () => {
      for (let i = 0; i < 2; i++) {
        const client = await connect(h, "2026-07-28", "all");
        const names = (await client.listTools()).tools.map((t) => t.name);
        expect(names).toEqual(["echo.hello", "echo.say"]);
        await client.close();
      }
    });
    expect(records.filter((r) => r.outcome === "motif_left_out")).toEqual([]);
    const client = await connect(h, "2026-07-28", "all");
    expect(await client.callTool({ name: "echo.say", arguments: { text: "still Echo" } })).toMatchObject({ content: [{ text: "still Echo" }] });
    await client.close();
  });
});

describe("security: Mcp-Method and Mcp-Name headers that disagree with the body", () => {
  it("get 400 HeaderMismatch and no Motif is called; only the body ever decides", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO", MOTIF_VAULT: "TEST_RECORDING_PRIVATE" });
    const h = await harness(env);
    const echoBefore = await counter(env, "MOTIF_ECHO").callCount();
    const vaultBefore = await counter(env, "MOTIF_VAULT").callCount();
    const call = modernCall("vault.open");
    for (const headers of [{ ...call.headers, "mcp-name": "echo.say" }, { ...call.headers, "mcp-method": "tools/list" }]) {
      const r = await post(h, call.body, headers);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: { code: number } }).error.code).toBe(-32020);
    }
    // A header naming a Tool the token holds never changes the decision for the body's Tool.
    const sayCall = modernCall("echo.say", { text: "x" });
    const r = await post(h, sayCall.body, { ...sayCall.headers, "mcp-name": "echo.say" });
    expect(r.status).toBe(200);
    const priv = await post(h, call.body, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call" });
    expect(await priv.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
    expect(await counter(env, "MOTIF_VAULT").callCount()).toBe(vaultBefore);
    expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(echoBefore + 1);
  });
});

// OPS-0004 PR 4b: a line's reason and Tool come from Cadence's own code
// words, never from what a client sent. The marker is word-shaped on purpose,
// so the logger's own "invalid" check would let it through: only the code-word
// mapping keeps it out.
const MARKER = "zq7marker";

describe("security: a client that names a hostile method or Tool", () => {
  it("never gets its method or Tool name into a log line", async () => {
    const h = await harness();
    const hostileTool = modernCall(`${MARKER}.${MARKER}`);
    const hostileMethod = { ...hostileTool.body, method: MARKER };
    const { lines, records } = await logsOf(async () => {
      await post(h, hostileTool.body, hostileTool.headers);
      await post(h, hostileMethod, hostileTool.headers);
    });
    expect(records.filter((r) => r.request_id !== null && r.request_id !== undefined)).toHaveLength(2);
    expect(lines.join("\n")).not.toContain(MARKER);
  });

  it("is logged as method \"other\" for a method Cadence doesn't know, and Tool \"unknown\" for a Tool no Motif offers", async () => {
    const h = await harness();
    const call = modernCall(`echo.${MARKER}`);
    const { records } = await logsOf(async () => {
      await post(h, call.body, call.headers);
      await post(h, { ...call.body, method: MARKER }, call.headers);
    });
    const [tool, method] = records.filter((r) => r.request_id !== null && r.request_id !== undefined);
    expect(tool).toMatchObject({ reason: "tools-call:unknown_tool", motif: null, tool: "unknown" });
    expect(String(method?.reason).split(":")[0]).toBe("other");
  });
});

describe("security: an error Cadence throws", () => {
  it("is logged by its class only, never its message", async () => {
    const env = freshEnv();
    const { lines, records } = await logsOf(async () => {
      writeRequestLog(env, { ...newRequestLog(crypto.randomUUID()), method: "tools/call", error: new RangeError(`${MARKER} at 10.0.0.7`) });
      cadenceLog(env).error(new TypeError(MARKER));
    });
    expect(records).toEqual([
      expect.objectContaining({ outcome: "error", error: "RangeError", reason: "tools-call" }),
      expect.objectContaining({ outcome: "error", error: "TypeError" }),
    ]);
    expect(lines.join("\n")).not.toContain(MARKER);
    expect(lines.join("\n")).not.toContain("10.0.0.7");
  });

  it("is logged by its class only when it escapes the request path, through console.error", async () => {
    const throwing = { ...testAuthority({}), authenticate: async () => Promise.reject(new RangeError(`${MARKER} at 10.0.0.7`)), recordUse: async () => {} };
    const h = await harness(freshEnv(), { authority: throwing });
    const call = modernCall("echo.say", { text: "x" });
    const { result, lines, records, errors } = await logsOf(async () => {
      const r = await post(h, call.body, call.headers);
      return { status: r.status, text: await r.text() };
    });
    expect(result.status).toBe(500);
    expect(result.text).not.toContain(MARKER);
    const line = records.find((r) => r.request_id !== null && r.request_id !== undefined);
    expect(line).toMatchObject({ error: "RangeError", status: 500 });
    expect(String(line?.reason).startsWith("tools-call")).toBe(true);
    expect(errors.some((e) => e.includes('"error":"RangeError"'))).toBe(true);
    expect(lines.join("\n")).not.toContain(MARKER);
    expect(lines.join("\n")).not.toContain("10.0.0.7");
  });
});

// FER-0013 (D-426): the Owner's browser session opens the Owner's own pages.
// It is no Grant, so here its cookie is nothing and its value a token Fermata never made.
describe("security: the Owner session's cookie sent to /mcp (FER-0013)", () => {
  const ID = "S".repeat(43);
  const COOKIE = `__Host-fermata-owner=${ID}`;
  const attempts: [string, Record<string, string>][] = [
    ["as a cookie, with no token", { cookie: COOKIE, authorization: "" }],
    ["as a bearer token", { authorization: `Bearer ${ID}` }],
    ["as a bearer token, whole cookie", { authorization: `Bearer ${COOKIE}` }],
    ["as both", { cookie: COOKIE, authorization: `Bearer ${ID}` }],
  ];

  it.each(attempts)("%s, then it is refused as no token or a made-up one is, and no Motif is called", async (_, headers) => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" });
    const h = await harness(env, { authority: authorityFor(env) });
    // The stand-in counts for the whole file.
    const before = await counter(env, "MOTIF_ECHO").callCount();
    const call = modernCall("echo.say", { text: "x" });
    const answer = async (extra: Record<string, string>) => {
      const r = await post(h, call.body, { ...call.headers, ...extra });
      return { status: r.status, challenge: r.headers.get("www-authenticate"), body: await r.text() };
    };
    const refused = await answer(headers);
    expect(refused.status).toBe(401);
    expect(refused).toEqual(await answer({ authorization: headers["authorization"] === "" ? "" : "Bearer made-up" }));
    expect(await counter(env, "MOTIF_ECHO").callCount()).toBe(before);
  });

  it("beside a good token, then the token alone decides", async () => {
    const env = freshEnv();
    const h = await harness(env, { authority: authorityFor(env) });
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const texts = [];
    for (const extra of [{}, { cookie: COOKIE }]) texts.push(await (await post(h, list, { authorization: "Bearer fermata-reader", ...extra })).text());
    expect(texts[1]).toBe(texts[0]);
  });
});
