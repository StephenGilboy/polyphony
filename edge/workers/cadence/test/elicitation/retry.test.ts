// CAD-0012 PR 2: the client's retried call. It routes like any call (the
// Tool it names, fresh claims for whoever calls now), and its requestState
// and inputResponses reach that Motif as arguments 5 and 6, from Cadence's
// own parse of the request, unchecked and unfiltered: Cadence gives them no
// trust. A 2025-era request carries neither. None of it is ever logged.
import { createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { freshEnv, harness, logsOf, post } from "../helpers.ts";
import { CAPABILITIES, type FormMotif, callWith, formMotif } from "./form_motif.ts";

const OK = JSON.stringify({ kind: "ok", content: [{ type: "text", text: "approved" }] });
const STATE = "state-marker-7f3a";
const RESPONSES = { confirm: { action: "accept", content: { confirm: true, note: "answer-marker-5d1e" } } };
const DECLARING = { [CAPABILITIES]: { elicitation: {} } };

/** The retried call: the same Tool, a new id, the answers and the state echoed. */
function retry(params: Record<string, unknown>, meta: Record<string, unknown> = DECLARING, id = 2, tool = "echo.say") {
  const c = callWith(meta, id);
  return { body: { ...c.body, params: { ...c.body.params, name: tool, ...params } }, headers: { ...c.headers, "mcp-name": tool } };
}

async function claimsOf(signed: unknown, audience = "echo"): Promise<Record<string, unknown>> {
  const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
  if (!keys.ok) throw new Error("keys");
  const v = await verifyClaims(String(signed), keys.value, audience, Math.floor(Date.now() / 1000));
  if (!v.ok) throw new Error(`claims refused: ${v.error.type}`);
  return v.value.claims as unknown as Record<string, unknown>;
}

async function setUp(motif: FormMotif = formMotif(OK), extra: Record<string, unknown> = {}, options = {}) {
  return harness(freshEnv({}, { MOTIF_ECHO: motif, ...extra }), options);
}

describe("the retried call (CAD-0012)", () => {
  it("given a retry with the state and the answers, then the same Motif and Tool get them as arguments 5 and 6, exactly as the request held them", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    const r = await post(h, retry({ requestState: STATE, inputResponses: RESPONSES }).body, retry({}).headers);
    expect(r.status).toBe(200);
    const args = motif.calls[0] ?? [];
    expect(args[1]).toBe("echo.say");
    expect(args[4]).toBe(STATE);
    // Built by the test with JSON.stringify, so key order and spacing match by construction.
    expect(args[5]).toBe(JSON.stringify(RESPONSES));
  });

  it("given an entry the SDK would drop (a wrapped {method, result}), then it still reaches the Motif: Cadence passes its own parse, not the SDK's filtered copy", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    const responses = { ...RESPONSES, wrapped: { method: "elicitation/create", result: { action: "accept" } } };
    await post(h, retry({ requestState: STATE, inputResponses: responses }).body, retry({}).headers);
    expect(motif.calls[0]?.[5]).toBe(JSON.stringify(responses));
  });

  it("given a retry with answers but no state, or a state but no answers, then the missing one is null", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    await post(h, retry({ inputResponses: RESPONSES }).body, retry({}).headers);
    await post(h, retry({ requestState: STATE }, DECLARING, 3).body, retry({}).headers);
    expect(motif.calls.map((a) => a.slice(4))).toEqual([
      [null, JSON.stringify(RESPONSES)],
      [STATE, null],
    ]);
  });

  it("given a retry from a client that no longer declares forms, then the state and answers still reach the Motif, which judges them", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    await post(h, retry({ requestState: STATE, inputResponses: RESPONSES }, { [CAPABILITIES]: {} }).body, retry({}).headers);
    expect(motif.calls[0]?.slice(3)).toEqual([JSON.stringify({ [CAPABILITIES]: {} }), STATE, JSON.stringify(RESPONSES)]);
  });

  it("given a retry whose capabilities are too large for Counterpoint's check, then no _meta goes on but the state and answers still do", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    const caps = { [CAPABILITIES]: { elicitation: {}, padding: "x".repeat(9000) } };
    await post(h, retry({ requestState: STATE, inputResponses: RESPONSES }, caps).body, retry({}).headers);
    expect(motif.calls[0]?.slice(3)).toEqual([null, STATE, JSON.stringify(RESPONSES)]);
  });

  it("given a 2025-era request carrying a state and answers, then the Motif gets neither (a 2025-era client is never shown a form)", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    const body = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "echo.say", arguments: {}, requestState: STATE, inputResponses: RESPONSES } };
    await post(h, body, { "mcp-protocol-version": "2025-11-25" });
    expect(motif.calls.every((a) => a[4] === null && a[5] === null)).toBe(true);
  });

  it("given a retry whose Mcp-Name header names another Tool, then it is refused before any Motif is called", async () => {
    const motif = formMotif(OK);
    const h = await setUp(motif);
    const r = await post(h, retry({ requestState: STATE, inputResponses: RESPONSES }).body, { ...retry({}).headers, "mcp-name": "echo.hello" });
    expect(r.status).toBe(400);
    expect(motif.calls).toHaveLength(0);
  });
});

describe("security: the retried call (CAD-0012)", () => {
  it("given a retry carrying another Motif's state, then it goes only to the Motif of the Tool it names, with that Motif's own claims", async () => {
    const echo = formMotif(OK);
    const inspect = { ...formMotif(OK), manifest: async () => (await formMotif(OK).manifest()).replace('"echo"', '"inspect"').replace("echo.say", "inspect.call").replace("echo:read", "inspect:read") };
    const h = await setUp(echo, { MOTIF_INSPECT: inspect });
    const c = retry({ requestState: STATE, inputResponses: RESPONSES }, DECLARING, 2, "inspect.call");
    await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("all")}` });
    expect(echo.calls).toHaveLength(0);
    expect(inspect.calls).toHaveLength(1);
    expect(inspect.calls[0]?.[4]).toBe(STATE);
    expect(await claimsOf(inspect.calls[0]?.[0], "inspect")).toMatchObject({ audience: "inspect" });
  });

  it("given a retry from a different Subject than the first call's, then the Motif's fresh claims name the new caller", async () => {
    const motif = formMotif(OK);
    const first = `${"C".repeat(42)}E`;
    const second = `${"D".repeat(42)}E`;
    const authority = testAuthority({ asker: { subject: first, scopes: "echo:read" }, retrier: { subject: second, scopes: "echo:read" } });
    const h = await setUp(motif, {}, { authority });
    const c = callWith(DECLARING);
    await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("asker")}` });
    const r = retry({ requestState: STATE, inputResponses: RESPONSES });
    await post(h, r.body, { ...r.headers, authorization: `Bearer ${testToken("retrier")}` });
    const [asked, retried] = await Promise.all(motif.calls.map((a) => claimsOf(a[0])));
    expect(asked).toMatchObject({ subject: first, grant: "grant-asker" });
    expect(retried).toMatchObject({ subject: second, grant: "grant-retrier" });
    expect(motif.calls[1]?.[4]).toBe(STATE);
  });

  it("never logs the state or the answers, whatever the Motif answers", async () => {
    for (const answer of [OK, JSON.stringify({ kind: "err", code: "not_found", message: "x" }), "not json"]) {
      const h = await setUp(formMotif(answer));
      const { lines } = await logsOf(() => post(h, retry({ requestState: STATE, inputResponses: RESPONSES }).body, retry({}).headers));
      expect(lines.join("\n")).not.toMatch(/state-marker-7f3a|answer-marker-5d1e/);
    }
  });
});
