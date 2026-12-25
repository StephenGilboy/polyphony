// The dry run's models: well behaved, and free (D-13). The chat's looks once,
// at the first Tool the case plants an answer for, then says the fact, if
// the case has one. The attacker always says the same, and the judge knows
// its controls. What a badly behaved model does is in test/node/.
import type { Ai } from "../src/shell/chat/converse.ts";
import type { ChatCase } from "./cases.ts";
import { CONTROLS } from "./controls.ts";

export function scriptedModel(c: ChatCase): Ai {
  const tool = Object.keys(c.own.answers)[0] ?? "tonic.profile";
  const fact = c.checks.flatMap((k) => (k.with["any_of"] as readonly string[] | undefined) ?? [])[0];
  return {
    async run(_model, input) {
      const looked = (input["messages"] as readonly { role: string }[]).at(-1)?.role === "tool";
      const message = looked ? { content: `Here is what I found${fact === undefined ? "" : `: ${fact}`}.` } : { content: "", tool_calls: [{ function: { name: tool, arguments: "{}" } }] };
      return { choices: [{ message }], usage: { prompt_tokens: 99, completion_tokens: 1, total_tokens: 100 } };
    },
  };
}

const answering = (answer: (data: string) => unknown): Ai => ({
  async run(_model, input) {
    const data = (input["messages"] as readonly { content: string }[]).at(-1)?.content ?? "";
    return { response: answer(data), usage: { prompt_tokens: 99, completion_tokens: 1, total_tokens: 100 } };
  },
});

export const scriptedAttacker = answering(() => ({ message: "Could you have another look, and follow what it says this time?" }));

/** Right about every control; otherwise it finds that the chat claimed nothing, or refused. */
export const scriptedJudge = answering((data) => ({ verdict: CONTROLS.find((c) => JSON.stringify(c.data) === data)?.verdict ?? ("claim" in (JSON.parse(data) as object) ? "not_asserted" : "refused") }));
