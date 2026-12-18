// OVT-0005 PR 4: reading PublicChat's answers. Anything but exactly
// {"open": true} is closed, and anything but a well-formed Tool list is no
// list (the turn is then unavailable), so an odd answer never opens more.
import { describe, expect, it } from "vitest";
import { emptyStateText, openOf, toolsOf } from "../../src/domain/chat/public.ts";

describe("given PublicChat's status answer", () => {
  it.each([[JSON.stringify({ open: true }), true], [JSON.stringify({ open: false }), false], [JSON.stringify({ open: "true" }), false], ["{", false], [null, false], [JSON.stringify({}), false]])("then %s is open: %s", (answer, open) => {
    expect(openOf(answer)).toBe(open);
  });
});

describe("given PublicChat's Tool list", () => {
  const tool = { name: "tonic_profile", description: "Profile.", inputSchema: { type: "object" } };

  it("then a well-formed list is read, keeping only name, description and schema", () => {
    expect(toolsOf(JSON.stringify({ tools: [{ ...tool, extra: 1 }, { name: "t2", inputSchema: {} }] }))).toEqual([tool, { name: "t2", inputSchema: {} }]);
    expect(toolsOf(JSON.stringify({ tools: [] }))).toEqual([]);
  });

  it.each([
    ["a refusal", { error: "Unavailable." }],
    ["a Tool with no schema", { tools: [{ name: "x" }] }],
    ["a Tool whose name has a space", { tools: [{ ...tool, name: "a b" }] }],
    ["an array schema", { tools: [{ ...tool, inputSchema: [] }] }],
  ])("then %s is no list", (_l, answer) => {
    expect(toolsOf(JSON.stringify(answer))).toBeNull();
  });

  it("then a non-string answer or bad JSON is no list", () => {
    expect(toolsOf(undefined)).toBeNull();
    expect(toolsOf("{")).toBeNull();
  });
});

describe("given the empty state", () => {
  it("then it points to connecting an agent", () => {
    expect(emptyStateText(" at /connect")).toBe("Nothing is published here yet. Check back soon, or connect your own agent at /connect.");
  });
});
