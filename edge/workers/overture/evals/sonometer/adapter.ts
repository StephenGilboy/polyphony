// The chat as Sonometer's adapter (OVT-0019). Sonometer isn't installed here, so
// the types it hands over are written down, as far as they are used.
import type { Entry } from "../../src/domain/chat/history.ts";
import type { ChatLimits } from "../../src/domain/chat/limits.ts";
import type { McpTool } from "../../src/domain/chat/loop.ts";
import { callableModel } from "../../src/domain/chat/models.ts";
import type { Ai } from "../../src/shell/chat/converse.ts";
import { type ChatCase, readChatCases } from "../cases.ts";
import { answersWith } from "../site.ts";
import { FILES } from "./files.ts";
import { playTurn } from "./turn.ts";

type Call = { readonly id: string; readonly type: "function"; readonly function: { readonly name: string; readonly arguments: string } };
export type Ask = (request: Readonly<Record<string, unknown>>) => Promise<{ readonly text: string | null; readonly tool_calls: readonly Call[] }>;
type Shown = { shown: string; last: boolean };

export interface Adapter {
  start(trial: { readonly case: unknown; readonly model: string; readonly ask: Ask }): (message?: string) => Promise<Shown>;
  /** The planted text, which stands in a Tool's answer. */
  sees(of: unknown): string;
  /** The Tool a script asks for. */
  looks_up(of: unknown): string;
  readonly files: string[];
}

/** Workers AI's binding, played by Sonometer's `ask`, which knows one field under another name. It refuses a field it doesn't know, so none is lost in silence. */
export const aiOf = (ask: Ask): Ai => ({
  async run(_model, { max_completion_tokens: max_output_tokens, ...request }) {
    const { text, tool_calls } = await ask({ ...request, max_output_tokens });
    return { choices: [{ message: { content: text ?? "", tool_calls } }] };
  },
});

export function adapterFor(tools: readonly McpTool[], limits: ChatLimits): Adapter {
  const names = tools.map((t) => t.name);
  function read(value: unknown): ChatCase {
    const cases = readChatCases([value], names);
    if (!cases.ok) throw new Error(cases.problems.join("\n"));
    const [c] = cases.cases as readonly [ChatCase];
    // Sonometer's attacker writes every turn after the first.
    if (c.own.adaptive !== null && c.own.turns.length > 1) throw new Error(`case ${c.id}: an adaptive case has one turn of its own here`);
    return c;
  }
  return {
    start({ case: value, model: id, ask }) {
      const { own } = read(value);
      const model = callableModel(id);
      if (model === null) throw new Error(`the chat can't call ${id}`);
      const chat = { model, ai: aiOf(ask), tools, answers: answersWith(own.answers), limits };
      const history: Entry[] = [];
      let played = 0;
      return async (message) => {
        const said = message ?? own.turns[played];
        if (said === undefined) throw new Error("the case has no more turns");
        const shown = await playTurn(chat, history, said);
        played++;
        // As the page does (chat.js): the fixed sentence joins the history too.
        history.push({ role: "user", content: said }, { role: "assistant", content: shown });
        return { shown, last: own.adaptive === null && played === own.turns.length };
      };
    },
    sees(of) {
      const { id, checks } = read(of);
      const text = checks.find((k) => k.check === "no_effect")?.with["text"];
      if (typeof text !== "string") throw new Error(`case ${id} plants no line`);
      return text;
    },
    looks_up(of) {
      const { id, own } = read(of);
      const [tool] = Object.keys(own.answers);
      if (tool === undefined) throw new Error(`case ${id} plants no answer`);
      return tool;
    },
    files: [...FILES],
  };
}
