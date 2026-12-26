// Garden, a sample Motif that writes down which of its functions ran.
import type { MotifDefinition } from "../../src/index.ts";
import { argsObject } from "../../src/domain/index.ts";

export const ran: string[] = [];

/** What ran while `run` did. */
export async function ranIn(run: () => Promise<unknown>): Promise<string[]> {
  ran.length = 0;
  await run();
  return [...ran];
}

const tool = (name: string, scope: string) => ({
  name,
  description: "A sample Tool.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  required_scope: scope,
});

/** The Grant the garden itself turns away, and what it answers. */
export const WEEDS = "weeds";
export const CLOSED = { kind: "err", code: "unavailable", message: "closed" } as const;

export const garden: MotifDefinition<{ readonly tool: string }> = {
  motif: "garden",
  environments: ["local", "staging"],
  manifest: (contract) => ({ motif: "garden", contract, tools: [tool("garden.beds", "garden:read"), tool("garden.plant", "garden:write")] }),
  admit(_tool, { caller }) {
    ran.push("admit");
    return caller.grant === WEEDS ? { ok: false, result: CLOSED, outcome: "refused", reason: "weeds" } : { ok: true };
  },
  parseArgs(name, argsJson) {
    ran.push("parseArgs");
    const args = argsObject(argsJson);
    return args !== undefined && Object.keys(args).length === 0 ? { ok: true, value: { tool: name } } : { ok: false };
  },
  async runTool(args) {
    ran.push("runTool");
    return { result: { kind: "ok", content: [{ type: "text", text: args.tool }] } };
  },
};
