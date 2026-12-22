// CAD-0012 PR 2: the dev form stub (test/dev/form_stub.ts) through Cadence,
// the same round trip the HUMAN check makes with Claude Code: the first call
// shows the stub's form, the retried call carries the state and the answer
// back, and the stub reads them with Counterpoint before it lets Echo answer.
import { describe, expect, it } from "vitest";
import { STUB_STATE, formStubCall } from "../dev/form_stub.ts";
import { freshEnv, harness, post } from "../helpers.ts";
import { CAPABILITIES, callWith, rpcAnswer } from "./form_motif.ts";
import { CONTRACT_VERSION } from "@polyphony/counterpoint";

const DECLARING = { [CAPABILITIES]: { elicitation: {} } };
const ECHOED = JSON.stringify({ kind: "ok", content: [{ type: "text", text: "echoed" }] });

function stubMotif() {
  const echoed: unknown[][] = [];
  const echo = async (...a: [string, string, string]) => {
    echoed.push(a);
    return ECHOED;
  };
  return {
    echoed,
    manifest: async () =>
      JSON.stringify({
        motif: "echo",
        contract: CONTRACT_VERSION,
        tools: [{ name: "echo.say", description: "A test Tool.", input_schema: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false }, required_scope: "echo:read" }],
      }),
    call: (s: string, t: string, a: string, m: string | null, rs: string | null, ir: string | null) => formStubCall(echo, s, t, a, m, rs, ir),
  };
}

function retried(state: unknown, responses: unknown, id = 2) {
  const c = callWith(DECLARING, id);
  return { body: { ...c.body, params: { ...c.body.params, requestState: state, inputResponses: responses } }, headers: c.headers };
}

async function textOf(r: Response): Promise<string> {
  const a = await rpcAnswer(r);
  return String((a.result?.["content"] as { text?: string }[] | undefined)?.[0]?.text);
}

describe("the dev form stub through Cadence (CAD-0012)", () => {
  it("asks first: the client gets the stub's form and its request state, and Echo is not called", async () => {
    const m = stubMotif();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: m }));
    const c = callWith(DECLARING, 1);
    const a = await rpcAnswer(await post(h, c.body, c.headers));
    expect(a.result).toMatchObject({ resultType: "input_required", requestState: STUB_STATE });
    expect(JSON.stringify(a.result)).toContain("Echo your text back?");
    expect(m.echoed).toHaveLength(0);
  });

  it("given the retry ticks the box, then Echo answers, with the call's own claims and arguments", async () => {
    const m = stubMotif();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: m }));
    const r = retried(STUB_STATE, { confirm: { action: "accept", content: { confirm: true } } });
    expect(await textOf(await post(h, r.body, r.headers))).toBe("echoed");
    expect(m.echoed).toHaveLength(1);
    expect(m.echoed[0]?.[1]).toBe("echo.say");
  });

  it.each([
    ["accept with the box unticked (as Claude Code can send)", { action: "accept", content: { confirm: false } }, "You said no, so nothing was echoed."],
    ["decline", { action: "decline" }, "You said no, so nothing was echoed."],
    ["cancel", { action: "cancel" }, "You closed the form, so nothing was echoed."],
  ])("given %s, then Echo is not called", async (_, response, said) => {
    const m = stubMotif();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: m }));
    const r = retried(STUB_STATE, { confirm: response });
    expect(await textOf(await post(h, r.body, r.headers))).toBe(said);
    expect(m.echoed).toHaveLength(0);
  });

  it.each([
    ["another request state", "not-the-stub-state", { confirm: { action: "accept", content: { confirm: true } } }],
    ["no answer for its form", STUB_STATE, { other: { action: "accept", content: { confirm: true } } }],
    ["a box that isn't a boolean", STUB_STATE, { confirm: { action: "accept", content: { confirm: "yes" } } }],
  ])("given %s, then Echo is not called and the client gets an error", async (_, state, responses) => {
    const m = stubMotif();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: m }));
    const r = retried(state, responses);
    const a = await rpcAnswer(await post(h, r.body, r.headers));
    expect(a.result).toMatchObject({ isError: true });
    expect(m.echoed).toHaveLength(0);
  });
});
