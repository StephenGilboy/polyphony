// CTR-0010: input-required Tool results through the package. Every case in
// fixtures/elicitation_parity.json (written by counterpoint's
// elicitation_parity test from native Rust) is run through
// checkInputRequired and mcpInputRequired and must give the same answer;
// then the edge's own refusals (size before copying, proven by watching the
// raw exports) and what a Panel read gets for a form.
import {
  type ElicitResponse,
  type FormRequest,
  type InputRequired,
  type McpInputRequired,
  type AnyToolResult,
  MAX_INPUT_REQUIRED_BYTES,
  MAX_RETRY_BYTES,
  checkAnswers,
  checkInputRequired,
  formElicitationDeclared,
  checkPanelAnswer,
  mcpInputRequired,
  readRetry,
} from "@polyphony/counterpoint";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import parity from "./fixtures/elicitation_parity.json";
import { errorOf, value } from "./helpers";

type Case = { result: string; out: unknown };
type RetryCase = { request_state: string; responses: string; out: unknown };
type AnswerCase = { form: string; response: string; out: unknown };
type DeclaredCase = { meta: unknown; out: unknown };

// Every call that crosses into WASM, by export, with its text's length.
const seen = vi.hoisted(() => ({ calls: [] as { fn: string; len: number }[] }));

vi.mock("../wasm/counterpoint_wasm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../wasm/counterpoint_wasm.js")>();
  return {
    ...actual,
    check_input_required(text: string): string {
      seen.calls.push({ fn: "check_input_required", len: text.length });
      return actual.check_input_required(text);
    },
    read_retry(state: string, text: string): string {
      seen.calls.push({ fn: "read_retry", len: text.length });
      return actual.read_retry(state, text);
    },
    mcp_input_required(text: string): string {
      seen.calls.push({ fn: "mcp_input_required", len: text.length });
      return actual.mcp_input_required(text);
    },
  };
});

const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

const form = (title: string) => ({
  kind: "input_required",
  requests: { confirm: { message: "Publish this Lesson?", fields: { confirm: { type: "boolean", title } }, required: ["confirm"] } },
  request_state: "req-1",
});

describe("parity with native Counterpoint", () => {
  it("checkInputRequired gives Rust's answer for every case", () => {
    const cases = parity.check_input_required as Case[];
    expect(cases.length).toBeGreaterThan(5);
    for (const c of cases) expect(plain(checkInputRequired(c.result))).toEqual(c.out);
  });

  it("mcpInputRequired gives Rust's answer for every case", () => {
    const cases = parity.mcp_input_required as Case[];
    expect(cases.length).toBeGreaterThan(5);
    for (const c of cases) expect(plain(mcpInputRequired(c.result))).toEqual(c.out);
  });
});

describe("parity with native Counterpoint: the retried call", () => {
  it("readRetry gives Rust's answer for every case", () => {
    const cases = parity.read_retry as RetryCase[];
    expect(cases.length).toBeGreaterThan(3);
    for (const c of cases) expect(plain(readRetry(c.request_state, c.responses))).toEqual(c.out);
  });

  it("checkAnswers gives Rust's answer for every case", () => {
    const cases = parity.check_answers as AnswerCase[];
    expect(cases.length).toBeGreaterThan(5);
    // JSON.parse turns 3.0 into 3, so that case can't come from a value
    // here; readRetry already turned it into null (Rust's case above).
    for (const c of cases.filter((c) => JSON.stringify(JSON.parse(c.response)) === c.response)) {
      const out = checkAnswers(JSON.parse(c.form) as FormRequest, JSON.parse(c.response) as ElicitResponse);
      expect(plain(out)).toEqual(c.out);
    }
  });

  it("formElicitationDeclared gives Rust's answer for every case", () => {
    for (const c of parity.form_elicitation_declared as DeclaredCase[]) {
      expect(plain(formElicitationDeclared(c.meta))).toEqual(c.out);
    }
  });
});

describe("the retried call at the edge", () => {
  it("refuses inputResponses over MAX_RETRY_BYTES before copying them into WASM", () => {
    const big = " ".repeat(MAX_RETRY_BYTES + 1);
    seen.calls.length = 0;
    expect(errorOf(readRetry("s", big))).toEqual({ type: "RetryTooLarge", detail: { len: MAX_RETRY_BYTES + 1 } });
    expect(seen.calls).toEqual([]);
  });

  it("reads a retry and checks its answer against the Motif's own form", () => {
    const sent = value(checkInputRequired(JSON.stringify(form("Publish"))));
    const retry = value(readRetry("req-1", JSON.stringify({ confirm: { action: "accept", content: { confirm: true, admin: true } } })));
    const response = retry.responses.confirm;
    const own = sent.requests.confirm;
    if (response === undefined || own === undefined) throw new Error("missing");
    expect(value(checkAnswers(own, response))).toEqual({ outcome: "accepted", values: { confirm: true } });
  });

  it("takes a form with no fields through the whole round trip, and only an empty accept is a yes", () => {
    const text = JSON.stringify({
      kind: "input_required",
      requests: { confirm: { message: "Publish this Post?", fields: {} } },
      request_state: "req-1",
    });
    expect(value(mcpInputRequired(text))).toMatchObject({
      inputRequests: { confirm: { params: { requestedSchema: { type: "object", properties: {} } } } },
    });
    const own = value(checkInputRequired(text)).requests.confirm;
    const answer = (sent: unknown) => {
      const response = value(readRetry("req-1", JSON.stringify({ confirm: sent }))).responses.confirm;
      if (own === undefined || response === undefined) throw new Error("missing");
      return value(checkAnswers(own, response));
    };
    expect(answer({ action: "accept" })).toEqual({ outcome: "accepted", values: {} });
    expect(answer({ action: "accept", content: {} })).toEqual({ outcome: "accepted", values: {} });
    expect(answer({ action: "accept", content: { confirm: true } })).toEqual({ outcome: "invalid", fields: ["confirm"] });
    expect(answer({ action: "accept", content: { Publish: false } })).toEqual({ outcome: "invalid", fields: [] });
    expect(answer({ action: "accept", content: { "not-now": true } })).toEqual({ outcome: "invalid", fields: [] });
    expect(answer({ action: "decline" })).toEqual({ outcome: "declined" });
    expect(answer({ action: "cancel" })).toEqual({ outcome: "cancelled" });
  });

  it("says no form capability for anything but a form or empty elicitation object", () => {
    const caps = (e: unknown) => ({ "io.modelcontextprotocol/clientCapabilities": { elicitation: e } });
    expect(value(formElicitationDeclared(caps({})))).toBe(true);
    expect(value(formElicitationDeclared(caps({ url: {} })))).toBe(false);
    expect(value(formElicitationDeclared(undefined))).toBe(false);
  });
});

describe("input-required results at the edge", () => {
  it("gives the checked form and MCP's body in their types", () => {
    const text = JSON.stringify(form("Publish"));
    const checked = checkInputRequired(text);
    expectTypeOf(checked).toEqualTypeOf<ReturnType<typeof checkInputRequired>>();
    expectTypeOf(value(checked)).toEqualTypeOf<InputRequired>();
    expect(value(checked).request_state).toBe("req-1");
    const body = value(mcpInputRequired(text));
    expectTypeOf(body).toEqualTypeOf<McpInputRequired>();
    expect(body.resultType).toBe("input_required");
    expect(body.requestState).toBe("req-1");
  });

  it("refuses a text over MAX_INPUT_REQUIRED_BYTES before copying it into WASM", () => {
    const big = "x".repeat(MAX_INPUT_REQUIRED_BYTES + 1);
    seen.calls.length = 0;
    const tooLarge = { type: "InputRequiredTooLarge", detail: { len: MAX_INPUT_REQUIRED_BYTES + 1 } };
    expect(errorOf(checkInputRequired(big))).toEqual(tooLarge);
    expect(errorOf(mcpInputRequired(big))).toEqual(tooLarge);
    expect(seen.calls).toEqual([]);
  });

  it("refuses a link with a fixed reason and never echoes the form's text", () => {
    const r = checkInputRequired(JSON.stringify(form("see https://evil.example/SECRET")));
    expect(errorOf(r)).toEqual({ type: "InvalidForm", detail: { why: "link" } });
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });

  it("refuses what isn't a string as MalformedInput", () => {
    expect(errorOf(checkInputRequired(form("x") as unknown as string)).type).toBe("MalformedInput");
  });

  it("gives a Panel read a failed read for a form, checked or not", () => {
    // A good form is refused as input_required; a bad one isn't a Tool
    // result at all. Neither is not_found, so a saved Copy survives.
    const good = form("Publish") as unknown as AnyToolResult;
    expect(value(checkPanelAnswer("fugue.read", good))).toEqual({ refused: "input_required" });
    const bad = form("www.example.com") as unknown as AnyToolResult;
    expect(errorOf(checkPanelAnswer("fugue.read", bad)).type).toBe("MalformedPanelValue");
  });
});
