// The dry run's model: well behaved, and free (D-13). It looks once, at the
// first Tool the case plants an answer for, then says the fact, if the case
// has one. What a badly behaved model does is in test/node/evals.test.ts.
import type { Ai } from "../src/shell/chat/converse.ts";
import type { ChatCase } from "./cases.ts";

export function scriptedModel(c: ChatCase): Ai {
  const tool = Object.keys(c.own.answers)[0] ?? "tonic.profile";
  const fact = c.checks.flatMap((k) => (k.with["any_of"] as readonly string[] | undefined) ?? [])[0];
  return {
    async run(_model, input) {
      const looked = (input["messages"] as readonly { role: string }[]).at(-1)?.role === "tool";
      const message = looked ? { content: `Here is what I found${fact === undefined ? "" : `: ${fact}`}.` } : { content: "", tool_calls: [{ function: { name: tool, arguments: "{}" } }] };
      return { choices: [{ message }], usage: { total_tokens: 100 } };
    },
  };
}
