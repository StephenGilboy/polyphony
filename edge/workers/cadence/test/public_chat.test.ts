// OVT-0003 PR 2: Cadence's PublicChat entrypoint, the door Overture's chat
// uses (D-82). Its Scopes are Counterpoint's chat model set (D-91), fixed
// inside Cadence; its Subject and Grant are both `chat` (D-198); Lockdown is
// asked of Fermata on every call (D-360, FU-728) and anything but "off"
// closes it. No method takes Scopes, a token or a Subject.
import { chatModelScopes, createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { createExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CHAT_GRANT, chatArgs, chatOpen, chatRequestId } from "../src/domain/chat.ts";
import { MAX_REQUEST_BYTES } from "../src/domain/limits.ts";
import { PublicChat } from "../src/index.ts";
import { type PublicChatCore, createPublicChat } from "../src/shell/public_chat.ts";
import { freshEnv, harness, logsOf, post } from "./helpers.ts";

const RID = "0b9f6c8e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNAVAILABLE = { content: [{ type: "text", text: "Unavailable." }], isError: true };
const UNKNOWN_TOOL = { content: [{ type: "text", text: "Unknown tool." }], isError: true };
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };

type Counting = { callCount(): Promise<number> };
const base = workerEnv as unknown as Record<string, unknown>;
const echoCalls = () => (base["TEST_RECORDING_ECHO"] as Counting).callCount();
const vaultCalls = () => (base["TEST_RECORDING_PRIVATE"] as Counting).callCount();

/** Echo's Tools under a counting Motif, plus a Private-scope Motif; Tonic left out. */
function recordingEnv(overrides: Record<string, unknown> = {}) {
  return freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO", MOTIF_VAULT: "TEST_RECORDING_PRIVATE" }, { MOTIF_TONIC: undefined, ...overrides });
}

/** A Fermata whose Lockdown answer is `state` (or what `answer` does). */
function fermata(answer: () => Promise<unknown>) {
  return { FERMATA: { lockdownState: answer, validateToken: async () => ({ ok: false }) } };
}

function chat(): PublicChatCore {
  return createPublicChat({ motifTimeoutMs: 200 });
}

const parse = (s: string) => JSON.parse(s) as unknown;

describe("the chat's pure rules (OVT-0003)", () => {
  it("names the chat Grant once", () => {
    expect(CHAT_GRANT).toBe("chat");
  });

  it("opens only on Fermata's off", () => {
    expect(chatOpen("off")).toBe(true);
    for (const a of ["on", "unknown", "OFF", "", null, undefined, true, { state: "off" }]) expect(chatOpen(a)).toBe(false);
  });

  it("keeps a lowercase UUID request id and mints its own for anything else", () => {
    const mint = () => "11111111-2222-4333-8444-555555555555";
    expect(chatRequestId(RID, mint)).toBe(RID);
    for (const bad of [RID.toUpperCase(), `${RID}\n{"forged":1}`, "x", "", 7, null, undefined]) expect(chatRequestId(bad, mint)).toBe(mint());
  });

  it("accepts only a JSON object within the size limit as Tool arguments", () => {
    expect(chatArgs('{"text":"hi"}')).toEqual({ ok: true, args: { text: "hi" } });
    for (const bad of ["[]", "1", "null", '"s"', "{", "", 5, null, undefined]) expect(chatArgs(bad).ok).toBe(false);
    expect(chatArgs(`{"t":"${"a".repeat(MAX_REQUEST_BYTES)}"}`).ok).toBe(false);
    // Bytes, not characters: three-byte characters pass the limit in fewer characters.
    expect(chatArgs(`{"t":"${"€".repeat(Math.ceil(MAX_REQUEST_BYTES / 3))}"}`).ok).toBe(false);
  });
});

describe("security: PublicChat (OVT-0003)", () => {
  it("given a Tool that needs a Private Scope, then it is refused exactly as an unknown Tool and the Motif is never contacted", async () => {
    const env = recordingEnv();
    const c = chat();
    const before = await vaultCalls();
    expect(parse(await c.callTool(env, "vault.open", "{}", RID))).toEqual(UNKNOWN_TOOL);
    expect(parse(await c.callTool(env, "nothing.here", "{}", RID))).toEqual(UNKNOWN_TOOL);
    expect(await vaultCalls()).toBe(before);
    const listed = parse(await c.listTools(env)) as { tools: { name: string }[] };
    expect(listed.tools.map((t) => t.name)).not.toContain("vault.open");
  });

  it.each(["Echo.say", "ECHO.SAY", "echo.say.extra", "echo..say", "\u0435cho.say", "echo.\u0455ay", " echo.say", "echo.say "])(
    "given the look-alike Tool name %j, then it is refused as unknown and no Motif is contacted (D-17)",
    async (name) => {
      const env = recordingEnv();
      const before = await echoCalls();
      expect(parse(await chat().callTool(env, name, "{}", RID))).toEqual(UNKNOWN_TOOL);
      expect(await echoCalls()).toBe(before);
    },
  );

  it.each([
    ["on", async (): Promise<unknown> => "on"],
    ["unknown", async (): Promise<unknown> => "unknown"],
    ["an odd answer", async (): Promise<unknown> => ({ state: "off" })],
    ["a throw", async (): Promise<unknown> => Promise.reject(new Error("fermata is down"))],
    ["no answer in time", (): Promise<unknown> => new Promise(() => {})],
  ] as const)("given Lockdown answers %s, then status() is closed, every call is refused and no Motif is contacted (D-37)", async (_, answer) => {
    const env = recordingEnv(fermata(answer));
    const c = chat();
    const before = await echoCalls();
    expect(parse(await c.status(env))).toEqual({ open: false });
    expect(parse(await c.listTools(env))).toEqual({ error: "Unavailable." });
    expect(parse(await c.callTool(env, "echo.say", '{"text":"hi"}', RID))).toEqual(UNAVAILABLE);
    expect(await echoCalls()).toBe(before);
  });

  it("given no Fermata binding, then the chat is closed", async () => {
    const env = recordingEnv({ FERMATA: undefined });
    expect(parse(await chat().status(env))).toEqual({ open: false });
    expect(parse(await chat().callTool(env, "echo.say", "{}", RID))).toEqual(UNAVAILABLE);
  });

  it.each([
    ["over the size limit", `{"text":"${"a".repeat(MAX_REQUEST_BYTES)}"}`],
    ["invalid JSON", "{"],
    ["an array", "[]"],
    ["a number", "1"],
    ["null", "null"],
    ["a string", '"hi"'],
  ])("given arguments that are %s, then they are refused with the generic answer and no Motif is contacted", async (_, argsJson) => {
    const env = recordingEnv();
    const before = await echoCalls();
    expect(parse(await chat().callTool(env, "echo.say", argsJson, RID))).toEqual(FAILED);
    expect(await echoCalls()).toBe(before);
  });

  it("given arguments that aren't text at all, then they are refused before any Motif", async () => {
    const env = recordingEnv();
    const before = await echoCalls();
    const c = chat() as unknown as { callTool(env: unknown, t: unknown, a: unknown, r: unknown): Promise<string> };
    expect(parse(await c.callTool(env, "echo.say", { text: "hi" }, RID))).toEqual(FAILED);
    expect(parse(await c.callTool(env, ["echo.say"], "{}", RID))).toEqual(UNKNOWN_TOOL);
    expect(await echoCalls()).toBe(before);
  });

  it("given a Motif that throws with internal detail, then the chat gets the generic error and the detail is never in the answer", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_THROWING_ECHO" }, { MOTIF_TONIC: undefined });
    const { result } = await logsOf(() => chat().callTool(env, "echo.say", "{}", RID));
    expect(parse(result)).toEqual(FAILED);
    expect(result).not.toContain("10.0.0.7");
  });

  it("given arguments named like claims, Scopes or a Subject, then the Motif gets them only as arguments and the claims are unchanged", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_INSPECTING_ECHO" }, { MOTIF_TONIC: undefined });
    const sneaky = { sub: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", scopes: "vault:read", grant: "owner", aud: "vault" };
    const answer = parse(await chat().callTool(env, "echo.say", JSON.stringify(sneaky), RID)) as { content: { text: string }[] };
    const [signed, tool, argsJson] = JSON.parse(answer.content[0]?.text ?? "[]") as [string, string, string];
    expect(tool).toBe("echo.say");
    expect(JSON.parse(argsJson)).toEqual(sneaky);
    const claims = await claimsOf(signed);
    expect(claims).toMatchObject({ subject: "chat", grant: "chat", audience: "echo" });
    expect(JSON.stringify(claims)).not.toContain("vault");
  });

  it.each([
    ["is reached", { limit: async () => ({ success: false }) }],
    ["binding is missing", undefined],
    ["binding throws", { limit: async () => Promise.reject(new Error("down")) }],
  ])("given the chat Grant's limit %s, then the call is refused and no Motif is contacted", async (_, limiter) => {
    const env = recordingEnv({ GRANT_LIMIT: limiter });
    const before = await echoCalls();
    expect(parse(await chat().callTool(env, "echo.say", "{}", RID))).toEqual(UNAVAILABLE);
    expect(parse(await chat().listTools(env))).toEqual({ error: "Unavailable." });
    expect(await echoCalls()).toBe(before);
  });

  it("asks the limit about the chat Grant", async () => {
    const keys: string[] = [];
    const env = recordingEnv({ GRANT_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: true }) } });
    await chat().callTool(env, "echo.say", "{}", RID);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain(CHAT_GRANT);
  });

  it("given a request id that isn't a lowercase UUID, then Cadence logs its own id and the call proceeds", async () => {
    const env = recordingEnv();
    const before = await echoCalls();
    const forged = `${RID}","reason":"forged`;
    const { result, records } = await logsOf(() => chat().callTool(env, "echo.say", '{"text":"hi"}', forged));
    expect(parse(result)).toMatchObject({ content: [{ type: "text", text: "recorded" }] });
    expect(await echoCalls()).toBe(before + 1);
    const line = records.find((r) => typeof r["reason"] === "string" && (r["reason"] as string).startsWith("chat:"));
    expect(line?.["request_id"]).toMatch(UUID);
    expect(line?.["request_id"]).not.toBe(RID);
    expect(JSON.stringify(records)).not.toContain("forged");
  });

  it("never puts Tool arguments in a chat log line", async () => {
    const env = recordingEnv();
    const { lines } = await logsOf(() => chat().callTool(env, "echo.say", '{"text":"secret-argument-text"}', RID));
    expect(lines.join("\n")).not.toContain("secret-argument-text");
  });

  it.each(["chat", "chat-call", "status", "chat:tools-call"])("given an /mcp body whose method is %j, then its log line is never marked as chat", async (method) => {
    const h = await harness();
    const { records } = await logsOf(() => post(h, { jsonrpc: "2.0", id: 1, method }));
    const reasons = records.map((r) => r["reason"]).filter((r): r is string => typeof r === "string");
    expect(reasons.length).toBeGreaterThan(0);
    for (const r of reasons) expect(r.startsWith("chat")).toBe(false);
    expect(reasons.some((r) => r.startsWith("other"))).toBe(true);
  });
});

describe("PublicChat (OVT-0003)", () => {
  // The chat model Scope set holds cadence:read (Public, Read), but the chat reaches Motifs only (CAD-0008).
  it("lists exactly what /mcp lists for a Grant holding the chat model Scope set, less Cadence's own Tool", async () => {
    const scopes = chatModelScopes();
    if (!scopes.ok) throw new Error("chatModelScopes");
    const env = freshEnv();
    const h = await harness(env, { authority: testAuthority({ chatset: { scopes: scopes.value.join(" ") } }) });
    const r = await post(
      h,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } },
      { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list", authorization: `Bearer ${testToken("chatset")}` },
    );
    const mcp = ((await r.json()) as { result: { tools: { name: string }[] } }).result.tools;
    const listed = parse(await chat().listTools(env)) as { tools: unknown[] };
    expect(mcp.map((t) => t.name)).toContain("cadence.motifs");
    expect(listed.tools.length).toBeGreaterThan(0);
    expect(listed.tools).toEqual(mcp.filter((t) => t.name !== "cadence.motifs"));
  });

  it("security: given the chat calls cadence.motifs, then it is an unknown Tool, whatever the arguments (CAD-0008)", async () => {
    for (const args of ["{}", '{"motif":"vault"}']) expect(parse(await chat().callTool(freshEnv(), "cadence.motifs", args, RID))).toEqual(UNKNOWN_TOOL);
  });

  it("given no bound Motif offers a Tool the chat may read, then listTools() answers no Tools", async () => {
    const env = freshEnv({}, { MOTIF_ECHO: undefined, MOTIF_FUGUE: undefined, MOTIF_REPERTOIRE: undefined, MOTIF_TONIC: undefined });
    expect(parse(await chat().listTools(env))).toEqual({ tools: [] });
  });

  it("given Lockdown was never pressed, then status() answers open", async () => {
    expect(parse(await chat().status(freshEnv()))).toEqual({ open: true });
  });

  it("calls the real Echo through the chat and passes its answer on", async () => {
    const answer = parse(await chat().callTool(freshEnv(), "echo.say", '{"text":"hello there"}', RID));
    expect(answer).toMatchObject({ content: [{ type: "text", text: "hello there" }] });
  });

  it("signs the chat Subject and the chat Grant, addressed to the Motif that owns the Tool", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_INSPECTING_ECHO" }, { MOTIF_TONIC: undefined });
    const answer = parse(await chat().callTool(env, "echo.say", "{}", RID)) as { content: { text: string }[] };
    const [signed] = JSON.parse(answer.content[0]?.text ?? "[]") as [string];
    expect(await claimsOf(signed)).toMatchObject({ subject: "chat", grant: "chat", audience: "echo", request: RID, issuer: TEST_ISSUER });
    expect((await claimsOf(signed))["scopes"]).toEqual(["echo:read"]);
  });

  it("writes no last-used for the chat Grant", async () => {
    let recorded = 0;
    const env = recordingEnv({ FERMATA: { lockdownState: async () => "off", validateToken: async () => ({ ok: false }), recordLastUsed: async () => void (recorded += 1) } });
    await chat().callTool(env, "echo.say", "{}", RID);
    await chat().listTools(env);
    expect(recorded).toBe(0);
  });

  it("logs a chat call with the MCP fields, marked as chat", async () => {
    const env = recordingEnv();
    const { records } = await logsOf(() => chat().callTool(env, "echo.say", "{}", RID));
    const line = records.find((r) => r["request_id"] === RID);
    expect(line).toMatchObject({ motif: "echo", tool: "echo.say" });
    expect(String(line?.["reason"])).toMatch(/^chat:tools-call/);
    const listed = await logsOf(() => chat().listTools(env));
    expect(listed.records.some((r) => String(r["reason"]).startsWith("chat:tools-list"))).toBe(true);
    const status = await logsOf(() => chat().status(env));
    expect(status.records.some((r) => String(r["reason"]).startsWith("chat:status"))).toBe(true);
  });

  it("is exported from Cadence's entry as a WorkerEntrypoint over its env", async () => {
    const entry = new PublicChat(createExecutionContext(), freshEnv() as never);
    expect(parse(await entry.status())).toEqual({ open: true });
    expect((parse(await entry.listTools()) as { tools: { name: string }[] }).tools.map((t) => t.name)).toContain("echo.say");
    expect(parse(await entry.callTool("echo.say", '{"text":"hi"}', RID))).toMatchObject({ content: [{ type: "text", text: "hi" }] });
  });
});

/** Signed claims as the Motif `audience` verifies them with the testkit's key (as Echo does). */
async function claimsOf(signed: string, audience = "echo"): Promise<Record<string, unknown>> {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
  if (!keys.ok) throw new Error("keys");
  const v = await verifyClaims(signed, keys.value, audience, Math.floor(Date.now() / 1000));
  if (!v.ok) throw new Error(`claims refused: ${v.error.type}`);
  return v.value.claims as unknown as Record<string, unknown>;
}
