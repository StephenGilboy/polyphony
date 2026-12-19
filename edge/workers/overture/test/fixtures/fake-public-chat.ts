// A fake of Cadence's PublicChat entrypoint for the chat's tests (OVT-0005
// PR 4): the same three methods answering JSON text as OVT-0003's do, with
// Lockdown, the Tool list and each Tool's answer scripted, and every call
// recorded. It lives under test/, so no build of the Worker contains it.

export const SAMPLE_TOOLS = [
  { name: "tonic_profile", description: "The Owner's public profile.", inputSchema: { type: "object", properties: {} } },
  { name: "tonic_work", description: "The Owner's work history.", inputSchema: { type: "object", properties: { year: { type: "integer" } } } },
];

export interface ToolCallSeen {
  readonly tool: string;
  readonly argsJson: string;
  readonly requestId: string;
}

export function fakePublicChat(opts: { open?: boolean | "throw"; tools?: readonly unknown[] | "refused"; answer?: (tool: string, argsJson: string) => string | Promise<string> } = {}) {
  const calls: ToolCallSeen[] = [];
  const asked = { status: 0, listTools: 0 };
  return {
    calls,
    asked,
    async status(): Promise<string> {
      asked.status++;
      if (opts.open === "throw") throw new Error("lockdown unreachable");
      return JSON.stringify({ open: opts.open ?? true });
    },
    async listTools(): Promise<string> {
      asked.listTools++;
      return opts.tools === "refused" ? JSON.stringify({ error: "Unavailable." }) : JSON.stringify({ tools: opts.tools ?? SAMPLE_TOOLS });
    },
    async callTool(tool: string, argsJson: string, requestId: string): Promise<string> {
      calls.push({ tool, argsJson, requestId });
      const text = opts.answer === undefined ? `${tool} result` : await opts.answer(tool, argsJson);
      return JSON.stringify({ content: [{ type: "text", text }] });
    },
  };
}
