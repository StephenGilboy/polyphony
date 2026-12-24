// CTR-0011 PR 3 (D-409): Cadence signs claims for one call. Through each of
// its doors (/mcp, the chat's callTool, the page read) the claims name the
// Tool it calls and carry the digest of exactly the texts it sends, for a
// Motif whose manifest says it reads that; a Motif from before Contract
// 0.2.2 gets the form it knows, so neither side has to be deployed first.
// The digest is worked out here by the test kit, not by Counterpoint.
import { CONTRACT_VERSION, createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { TEST_ISSUER, TEST_KEY, bytesOfHex, namedCall } from "@polyphony/testkit/claims";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "../../../../crates/counterpoint/tests/fixtures/named_call_at_0_2_1.json";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { TEST_OWNER } from "../../motif-repertoire/test/fixtures/config.ts";
import { CAPABILITIES, callWith, rpcAnswer } from "./elicitation/form_motif.ts";
import { type Harness, freshEnv, harness, logsOf, post } from "./helpers.ts";
import { PROFILE, own, page, read, world } from "./page_read_world.ts";
import { FRESH_MS, advance, answered, probe, registryWith, resetClock, tool } from "./registry/states.ts";

const RID = "0b9f6c8e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
const OK = JSON.stringify({ kind: "ok", content: [{ type: "text", text: "called" }] });
const REFUSED = JSON.stringify({ kind: "err", code: "refused", message: "Refused." });
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };
const DECLARING = { [CAPABILITIES]: { elicitation: {} } };
const RESPONSES = { confirm: { action: "accept", content: { confirm: true, note: "hé" } } };

type Sent = [signed: string, tool: string, argsJson: string, metaJson: string | null, requestState: string | null, inputResponsesJson: string | null];

async function claimsOf(signed: string, audience = "echo") {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
  if (!keys.ok) throw new Error("keys");
  const v = await verifyClaims(signed, keys.value, audience, Math.floor(Date.now() / 1000));
  if (!v.ok) throw new Error(`claims refused: ${v.error.type}`);
  return v.value.claims;
}

/** The `call` the claims must have for what the Motif received. */
function forWhatArrived([, name, argsJson, metaJson, requestState, inputResponsesJson]: Sent) {
  return namedCall(name, { argsJson, metaJson, requestState, inputResponsesJson });
}

const manifestAt = (contract: string) => JSON.stringify({ motif: "echo", contract, tools: [tool("echo.say", "echo:read")] });

/** Echo as a plain object that answers every call and keeps what it was sent. */
function current() {
  const calls: Sent[] = [];
  return { calls, manifest: async () => manifestAt(CONTRACT_VERSION), call: async (...sent: Sent) => (calls.push(sent), OK) };
}

/** What a Motif built with Counterpoint 0.2.1 does with claims: its strict decoder refuses any with a field it doesn't know. */
function acceptedBefore(signed: string): boolean {
  const payload = JSON.parse(atob((signed.split(".")[2] ?? "").replaceAll("-", "+").replaceAll("_", "/"))) as object;
  const known = ["audience", "expires_at", "grant", "issued_at", "issuer", "request", "scopes", "subject"];
  return Object.keys(payload).every((k) => known.includes(k));
}

/** Echo as it was before Contract 0.2.2. */
function before() {
  const calls: Sent[] = [];
  return { calls, manifest: async () => manifestAt("0.2.1"), call: async (...sent: Sent) => (calls.push(sent), acceptedBefore(sent[0]) ? OK : REFUSED) };
}

/** A tools/call for echo.say with every value a retried call carries. */
function retried(requestState = "state-marker") {
  const c = callWith(DECLARING);
  return { body: { ...c.body, params: { ...c.body.params, arguments: { text: "hé" }, requestState, inputResponses: RESPONSES } }, headers: c.headers };
}

async function mcp(h: Harness, c = retried()) {
  return (await rpcAnswer(await post(h, c.body, c.headers))).result;
}

const chatSays = async (env: Record<string, unknown>, args = '{"text":"hé"}') => JSON.parse(await createPublicChat().callTool(env, "echo.say", args, RID)) as unknown;

afterEach(resetClock);

describe("security: every door signs for the one call it sends (D-409)", () => {
  it("/mcp: given a call and a retried call with every value, then each has claims for its own Tool and texts", async () => {
    const echo = current();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: echo }));
    const old = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo.say", arguments: {} } };
    await post(h, old, { "mcp-protocol-version": "2025-11-25" });
    await mcp(h);
    expect(echo.calls).toHaveLength(2);
    const [plain, full] = echo.calls as [Sent, Sent];
    expect(plain.slice(1)).toEqual(["echo.say", "{}", null, null, null]);
    expect(full.slice(1)).toEqual(["echo.say", '{"text":"hé"}', JSON.stringify(DECLARING), "state-marker", JSON.stringify(RESPONSES)]);
    const [a, b] = [await claimsOf(plain[0]), await claimsOf(full[0])];
    expect(a.call).toEqual(await forWhatArrived(plain));
    expect(b.call).toEqual(await forWhatArrived(full));
    expect(a.call?.sha256).not.toBe(b.call?.sha256);
  });

  it("the chat's callTool: given a call, then its claims are for that Tool and those arguments", async () => {
    const echo = current();
    expect(await chatSays(freshEnv({}, { MOTIF_ECHO: echo }))).toMatchObject({ content: [{ text: "called" }] });
    const [sent] = echo.calls as [Sent];
    expect((await claimsOf(sent[0])).call).toEqual(await forWhatArrived(sent));
  });

  it("the page read: given a Page with a Panel, then its read's claims are for that Tool and those arguments", async () => {
    const w = await world();
    await read(w, page(own, PROFILE));
    const [c] = w.tonic.calls;
    if (c === undefined) throw new Error("no read");
    const sent = [c.signed, c.tool, c.args, ...c.rest] as Sent;
    expect((await claimsOf(sent[0], "tonic")).call).toEqual(await forWhatArrived(sent));
  });

  it("the real Echo and Tonic, which compare what arrived with the claims, answer such calls", async () => {
    const h = await harness();
    expect(await mcp(h)).toMatchObject({ content: [{ text: "hé" }] });
    expect(await chatSays(freshEnv())).toMatchObject({ content: [{ text: "hé" }] });
  });

  it("the real Repertoire takes a retried form call past that check: it fails only at its storage, which this test leaves empty", async () => {
    const authority = testAuthority({ curator: { subject: TEST_OWNER, scopes: "repertoire:curate" } });
    const h = await harness(freshEnv(), { authority });
    const c = callWith(DECLARING);
    const body = { ...c.body, params: { ...c.body.params, name: "repertoire.approve", arguments: { references: ["P-1"] }, requestState: "0".repeat(32), inputResponses: { approve: { action: "accept", content: {} } } } };
    const { records } = await logsOf(async () => post(h, body, { ...c.headers, "mcp-name": "repertoire.approve", authorization: `Bearer ${testToken("curator")}` }));
    expect(records.find((x) => x["tool"] === "repertoire.approve")).toMatchObject({ motif: "repertoire", reason: "tools-call:motif:unavailable" });
  });

  it("given a requestState that can't be hashed as it is, then the client gets the generic failure, the Motif is never called and the line says refused, without the text", async () => {
    const echo = current();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: echo }));
    // Sent as a JSON escape: a lone surrogate can't travel as UTF-8.
    const c = retried("state-marker");
    const text = JSON.stringify(c.body).replace('"state-marker"', '"state-marker\\ud800"');
    const { result, lines, records } = await logsOf(async () => rpcAnswer(await post(h, text, c.headers)));
    expect(result.result).toMatchObject(FAILED);
    expect(echo.calls).toHaveLength(0);
    expect(records.find((x) => x["tool"] === "echo.say")).toMatchObject({ motif: "echo", outcome: "refused", reason: "tools-call:call_texts:MalformedInput" });
    expect(lines.join("\n")).not.toContain("state-marker");
    // Nothing was wrong with the Motif, so its breaker counts nothing and the next call goes through.
    expect(await mcp(h)).toMatchObject({ content: [{ text: "called" }] });
  });
});

describe("the change-over: either side may be deployed first (D-409)", () => {
  it("the stand-in for a Motif from before refuses what the real 0.2.1 decoder refused", () => {
    expect(fixture.contract_0_2_1_answers).toEqual({ type: "MalformedClaims", detail: "payload is not claims JSON" });
    expect(acceptedBefore(fixture.signed)).toBe(false);
  });

  it("given a Motif from before, then every door sends the form it reads and it answers", async () => {
    const old = before();
    const env = freshEnv({}, { MOTIF_ECHO: old });
    expect(await mcp(await harness(env))).toMatchObject({ content: [{ text: "called" }] });
    expect(await chatSays(env)).toMatchObject({ content: [{ text: "called" }] });
    expect(old.calls).toHaveLength(2);
    for (const [signed] of old.calls) expect(Object.keys(await claimsOf(signed))).not.toContain("call");
  });

  it("given a Motif deployed again with this version, then it gets the form without a call until a probe has seen it and the snapshot is read again, and the named one from then on, and answers both", async () => {
    const echo = current();
    const env = freshEnv({}, { MOTIF_ECHO: echo });
    const sees = (contract: string) => probe({ MOTIF_ECHO: answered(manifestAt(contract)) });
    const old = [sees("0.2.1"), sees("0.2.1"), sees("0.2.1")];
    // The registry before and after the probe that sees the new manifest.
    let registry = (await registryWith(env, ...old)).ns;
    const seen = (await registryWith(env, ...old, sees(CONTRACT_VERSION))).ns;
    env["REGISTRY"] = { getByName: (name: string) => registry.getByName(name) };
    const h = await harness(env);
    const named = async () => {
      expect(await mcp(h)).toMatchObject({ content: [{ text: "called" }] });
      return (await claimsOf((echo.calls.at(-1) as Sent)[0])).call !== undefined;
    };
    expect(await named()).toBe(false);
    registry = seen;
    expect(await named()).toBe(false);
    advance(FRESH_MS + 1);
    expect(await named()).toBe(true);
  });
});
