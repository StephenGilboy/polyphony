// A fake Workers AI binding for the chat's tests (OVT-0005, D-13, D-27): it
// answers each `run` call with the next scripted step, in Workers AI's
// chat-completions shape, and records what it was asked. It lives under
// test/, so no build of the Worker can contain it. No step spends anything.

export interface Step {
  readonly text?: string;
  readonly toolCalls?: readonly { name: string; arguments: unknown; id?: string }[];
  /** Total tokens reported; null reports no usage at all. Defaults to 100. */
  readonly usage?: number | null;
  /** Throw instead of answering, as a Workers AI error or timeout does. */
  readonly error?: string;
}

/** Workers AI's usage report for a call of `total` tokens: its three figures add up. */
const usageReport = (total: number) => ({ prompt_tokens: total - 1, completion_tokens: 1, total_tokens: total });

export interface AiCall {
  readonly model: string;
  readonly input: Record<string, unknown>;
}

export function scriptedAi(steps: readonly Step[]): { readonly calls: AiCall[]; run(model: string, input: Record<string, unknown>): Promise<unknown> } {
  const calls: AiCall[] = [];
  let at = 0;
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input: structuredClone(input) });
      const s = steps[at++];
      if (s === undefined) throw new Error("fake AI: no step left");
      if (s.error !== undefined) throw new Error(s.error);
      const tool_calls = (s.toolCalls ?? []).map((c, i) => ({ id: c.id ?? `call_${at}_${i}`, type: "function", function: { name: c.name, arguments: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments) } }));
      const usage = s.usage === null ? undefined : usageReport(s.usage ?? 100);
      return { choices: [{ message: { role: "assistant", content: s.text ?? "", ...(tool_calls.length > 0 ? { tool_calls } : {}) } }], ...(usage === undefined ? {} : { usage }) };
    },
  };
}

/** A fake Workers AI that answers every call with `text` and `usage` tokens. */
export function answeringAi(text = "Hello from the fake.", usage: number | null = 100): { readonly calls: AiCall[]; run(model: string, input: Record<string, unknown>): Promise<unknown> } {
  const calls: AiCall[] = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input: structuredClone(input) });
      return { choices: [{ message: { role: "assistant", content: text } }], ...(usage === null ? {} : { usage: usageReport(usage) }) };
    },
  };
}
