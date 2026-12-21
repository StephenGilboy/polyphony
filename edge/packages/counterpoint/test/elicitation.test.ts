// CTR-0010: input-required Tool results through the package. Every case in
// fixtures/elicitation_parity.json (written by counterpoint's
// elicitation_parity test from native Rust) is run through
// checkInputRequired and mcpInputRequired and must give the same answer;
// then the edge's own refusals (size before copying, proven by watching the
// raw exports) and what a Panel read gets for a form.
import {
  type InputRequired,
  type McpInputRequired,
  type AnyToolResult,
  MAX_INPUT_REQUIRED_BYTES,
  checkInputRequired,
  checkPanelAnswer,
  mcpInputRequired,
} from "@polyphony/counterpoint";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import parity from "./fixtures/elicitation_parity.json";
import { errorOf, value } from "./helpers";

type Case = { result: string; out: unknown };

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
