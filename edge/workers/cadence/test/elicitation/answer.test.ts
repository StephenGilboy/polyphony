// CAD-0012 PR 1: a Motif's input-required answer, through Cadence. A client
// that declares form elicitation on a 2026-07-28 request gets Counterpoint's
// rendering of the form; every other caller (no declaration, a 2025-era
// request, the public chat) gets one plain refusal and never the form. A
// Motif sees only the request's client capabilities, never the rest of its
// _meta. Nothing of a form reaches a log line.
import { mcpInputRequired } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { createPublicChat } from "../../src/shell/public_chat.ts";
import { connect, freshEnv, harness, logsOf, post } from "../helpers.ts";
import { CAPABILITIES, GOOD_FORM, LINKED_FORM, callWith, formMotif } from "./form_motif.ts";

const NEEDS_FORMS = { content: [{ type: "text", text: "This tool needs a client that can show forms." }], isError: true };
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };
const MARKERS = ["form-marker-91c2", "state-marker-7f3a", "evil.example"];

type RpcAnswer = { result?: Record<string, unknown>; error?: { code: number } };

/** A JSON-RPC answer, whether it came as JSON or as one SSE message. */
async function rpcAnswer(r: Response): Promise<RpcAnswer> {
  const text = await r.text();
  const data = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data: ")) ?? "").slice(6);
  return JSON.parse(data) as RpcAnswer;
}

async function setUp(answer?: string) {
  const motif = formMotif(answer);
  const h = await harness(freshEnv({}, { MOTIF_ECHO: motif }));
  return { motif, h };
}

async function callAs(meta: Record<string, unknown>, answer?: string) {
  const { motif, h } = await setUp(answer);
  const c = callWith(meta);
  const { result, records, lines } = await logsOf(async () => {
    const r = await post(h, c.body, c.headers);
    return rpcAnswer(r);
  });
  const line = records.find((r) => r.request_id !== undefined);
  return { answer: result, motif, line, lines };
}

const rendered = () => {
  const r = mcpInputRequired(GOOD_FORM);
  if (!r.ok) throw new Error("GOOD_FORM must be a form Counterpoint accepts");
  return r.value;
};

describe("a Motif's input-required answer (CAD-0012)", () => {
  it.each([
    ["an empty elicitation object (form mode)", {}],
    ["a form object", { form: {} }],
    ["form and url", { form: {}, url: {} }],
  ])("given a 2026-07-28 client declaring %s, then it gets Counterpoint's rendering of the Motif's form as the call's result", async (_, elicitation) => {
    const { answer, line } = await callAs({ [CAPABILITIES]: { elicitation } });
    expect(answer.error).toBeUndefined();
    // The SDK adds only its own serverInfo _meta beside Counterpoint's rendering.
    const { _meta, ...rest } = answer.result ?? {};
    expect(rest).toEqual(rendered());
    expect(Object.keys((_meta ?? {}) as object)).toEqual(["io.modelcontextprotocol/serverInfo"]);
    expect(line).toMatchObject({ outcome: "input_required", motif: "echo", tool: "echo.say" });
  });

  it.each([
    ["url mode only", { [CAPABILITIES]: { elicitation: { url: {} } } }],
    ["no elicitation", { [CAPABILITIES]: {} }],
  ])("given a client declaring %s, then the Tool is refused with a plain reason and the form never reaches it", async (_, meta) => {
    const { answer, line } = await callAs(meta);
    expect(answer.error).toBeUndefined();
    expect(answer.result).toMatchObject(NEEDS_FORMS);
    expect(JSON.stringify(answer)).not.toContain("form-marker-91c2");
    expect(line).toMatchObject({ outcome: "form_refused", reason: "tools-call:no_elicitation" });
  });

  it("given capabilities too large for Counterpoint's check, then forms are not allowed (fail closed) and the Motif gets no _meta", async () => {
    const { answer, motif } = await callAs({ [CAPABILITIES]: { elicitation: {}, padding: "x".repeat(9000) } });
    expect(answer.result).toMatchObject(NEEDS_FORMS);
    expect(motif.calls[0]?.[3]).toBeNull();
  });

  it("given a 2025-era client, then the Tool is refused with the same reason and its Motif gets no _meta", async () => {
    const { motif, h } = await setUp();
    const client = await connect(h, "2025-11-25");
    expect(await client.callTool({ name: "echo.say", arguments: {} })).toEqual(NEEDS_FORMS);
    expect(motif.calls[0]?.[3]).toBeNull();
    await client.close();
  });

  it("given a 2025-era request carrying the capabilities key anyway, then the era decides: refused, and no _meta reaches the Motif", async () => {
    const { motif, h } = await setUp();
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo.say", arguments: {}, _meta: { [CAPABILITIES]: { elicitation: {} } } } };
    const r = await rpcAnswer(await post(h, body, { "mcp-protocol-version": "2025-11-25" }));
    expect(r.result).toMatchObject(NEEDS_FORMS);
    expect(motif.calls[0]?.[3]).toBeNull();
  });

  it("given the public chat, then a form-asking answer is refused with the same reason and the Motif gets no _meta", async () => {
    const motif = formMotif();
    const env = freshEnv({}, { MOTIF_ECHO: motif, MOTIF_TONIC: undefined });
    const out = JSON.parse(await createPublicChat({ motifTimeoutMs: 1000 }).callTool(env, "echo.say", "{}", "0b9f6c8e-1d2a-4c3b-9e8f-7a6b5c4d3e2f"));
    expect(out).toEqual(NEEDS_FORMS);
    expect(motif.calls[0]?.slice(3)).toEqual([null, null, null]);
  });

  it("given any tools/call, then the Motif gets as argument 4 a _meta holding only the client's capabilities, never its name, trace or other keys", async () => {
    const caps = { elicitation: {}, roots: { listChanged: true } };
    const { motif } = await callAs({ [CAPABILITIES]: caps, "io.modelcontextprotocol/clientInfo": { name: "client-name-marker", version: "9" }, traceparent: "00-trace-marker", "x.example/custom": 1 }, JSON.stringify({ kind: "ok", content: [{ type: "text", text: "done" }] }));
    const args = motif.calls[0] ?? [];
    expect(args).toHaveLength(6);
    expect(args[3]).toBe(JSON.stringify({ [CAPABILITIES]: caps }));
    expect(args.slice(4)).toEqual([null, null]);
  });

  it("given a client that declares capabilities without forms, then the Motif still gets them, so it can tell why", async () => {
    const { motif } = await callAs({ [CAPABILITIES]: { roots: {} } });
    expect(motif.calls[0]?.[3]).toBe(JSON.stringify({ [CAPABILITIES]: { roots: {} } }));
  });

  it("ok and err answers are unchanged by the new kind", async () => {
    const ok = await callAs({ [CAPABILITIES]: { elicitation: {} } }, JSON.stringify({ kind: "ok", content: [{ type: "text", text: "hi" }] }));
    expect(ok.answer.result).toMatchObject({ content: [{ type: "text", text: "hi" }] });
    const err = await callAs({ [CAPABILITIES]: { elicitation: {} } }, JSON.stringify({ kind: "err", code: "not_found", message: "detail" }));
    expect(err.answer.result).toMatchObject({ content: [{ type: "text", text: "Not found." }], isError: true });
  });

  it("an input-required answer, shown or refused, counts as an answer for the isolate's breaker, never a failure", async () => {
    const motif = formMotif();
    const h = await harness(freshEnv({}, { MOTIF_ECHO: motif }));
    // Three shown in a row, then three refused in a row: each run is longer than the test
    // policy's isolate_open_after, so either kind counted as a failure would open the breaker
    // (any answer resets the count, so alternating them would not show it).
    for (let i = 0; i < 6; i++) {
      const shown = i < 3;
      const c = callWith({ [CAPABILITIES]: shown ? { elicitation: {} } : {} }, i + 1);
      const r = await rpcAnswer(await post(h, c.body, c.headers));
      expect(r.result).toMatchObject(shown ? rendered() : NEEDS_FORMS);
    }
    expect(motif.calls).toHaveLength(6);
  });
});

describe("security: input-required answers (CAD-0012)", () => {
  it("given a form Counterpoint's check refuses, then the client sees the generic failure, never the form, and the log names only the reason", async () => {
    const { answer, line, lines } = await callAs({ [CAPABILITIES]: { elicitation: {} } }, LINKED_FORM);
    expect(answer.result).toMatchObject(FAILED);
    expect(JSON.stringify(answer)).not.toContain("evil.example");
    expect(line).toMatchObject({ outcome: "bad_answer" });
    expect(String(line?.reason)).toMatch(/^tools-call:form:[A-Za-z]+$/);
    for (const m of MARKERS) expect(lines.join("\n")).not.toContain(m);
  });

  it.each([
    ["shown", { [CAPABILITIES]: { elicitation: {} } }],
    ["refused", { [CAPABILITIES]: {} }],
  ])("given a form that is %s, then no log line holds its text or its request state", async (_, meta) => {
    const { lines } = await callAs(meta);
    for (const m of MARKERS) expect(lines.join("\n")).not.toContain(m);
  });
});
