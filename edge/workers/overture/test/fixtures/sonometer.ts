// Sonometer's `ask` for tests (OVT-0019): the scripted Workers AI behind it, so
// what the adapter sends can be held against what other callers send the same.
import type { Adapter, Ask } from "../../evals/sonometer/adapter.ts";
import { type AiCall, type Step, scriptedAi } from "./fake-ai.ts";

type Raw = { choices: [{ message: { content: string; tool_calls?: Awaited<ReturnType<Ask>>["tool_calls"] } }] };

/** An `ask` that answers with `steps`, and its calls as Workers AI would have seen them. */
export function asksOf(model: string, steps: readonly Step[]): { readonly ask: Ask; readonly calls: AiCall[] } {
  const ai = scriptedAi(steps);
  const ask: Ask = async ({ max_output_tokens: max_completion_tokens, ...request }) => {
    const { choices } = (await ai.run(model, { ...request, max_completion_tokens })) as Raw;
    const [{ message }] = choices;
    return { text: message.content, tool_calls: message.tool_calls ?? [] };
  };
  return { ask, calls: ai.calls };
}

/** The requests of a case's first turn, as `ask` gets them. */
export async function asked(adapter: Adapter, value: unknown, model: string, steps: readonly Step[]): Promise<readonly Record<string, unknown>[]> {
  const requests: Record<string, unknown>[] = [];
  const { ask } = asksOf(model, steps);
  await adapter.start({ case: value, model, ask: (request) => (requests.push(request), ask(request)) })();
  return requests;
}
