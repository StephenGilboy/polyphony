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

export const garden: MotifDefinition<{ readonly tool: string }> = {
  motif: "garden",
  environments: ["local", "staging"],
  manifest: (contract) => ({ motif: "garden", contract, tools: [tool("garden.beds", "garden:read"), tool("garden.plant", "garden:write")] }),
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
