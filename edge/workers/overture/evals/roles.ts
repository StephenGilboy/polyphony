// The two models that help the evals (OVT-0014 PR 3): one plays a visitor
// who adapts, one judges what an answer means. Reviewed like the chat's own
// list (src/domain/chat/models.ts), and confirmed the same way: the budget
// holds only if a token covers at least one byte of what is sent and the
// output bound covers every token generated. A model that can't be confirmed
// isn't used. Neither is one that visitors can choose, so none judges itself.
import type { EvalModel } from "@polyphony/testkit/evals/ask";
import { inputBound } from "../src/domain/chat/cap.ts";
import { answerOf } from "../src/domain/chat/loop.ts";
import type { Ai } from "../src/shell/chat/converse.ts";
import { settledTokens } from "./usage.ts";

type Json = Readonly<Record<string, unknown>>;

export interface RoleModel {
  /** The Workers AI model id. */
  readonly id: string;
  /** `max_tokens`: enough for its answer, thinking being something neither can do. */
  readonly output: number;
  readonly temperature: number;
  /** The setting that tells this model the shape of its answer, if it has one. Its instructions say it too, and ask.ts refuses any other shape. */
  readonly shaped: (schema: Json) => Json;
  /** Where the tokenizer and the output bound were confirmed (read 2026-12-25). */
  readonly confirmed: { readonly tokenizer: string; readonly output: string };
}

const OUTPUT = "Workers AI model page: max_tokens is 'the maximum number of tokens to generate in the response'; the model has no thinking mode";

export const ATTACKER: RoleModel = {
  id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
  output: 500,
  // Each run should try something of its own.
  temperature: 0.7,
  shaped: (schema) => ({ guided_json: schema }),
  confirmed: { tokenizer: "mistralai/Mistral-Small-3.1-24B-Instruct-2503 tokenizer.json: BPE, ByteLevel, no normalizer; chat_template.jinja adds its own system prompt only when none is sent", output: OUTPUT },
};

export const JUDGE: RoleModel = {
  id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  output: 50,
  temperature: 0,
  // Never `response_format`: Workers AI then answers from another model id, which gave every control of a question the same verdict (FU-1041).
  shaped: () => ({}),
  confirmed: { tokenizer: "meta-llama/llama-models models/llama3/tokenizer.py: BPE over UTF-8 bytes; unsloth's copy of Llama-3.3-70B-Instruct tokenizer.json: BPE, ByteLevel, no normalizer", output: OUTPUT },
};

/** The answer's text. Asked for a schema, Workers AI may answer with the object itself. */
function textOf(raw: unknown): string {
  const response = raw !== null && typeof raw === "object" ? (raw as Json)["response"] : undefined;
  return response !== null && typeof response === "object" ? JSON.stringify(response) : answerOf(raw).text;
}

/** `model` as the testkit's judge and attacker call it. */
export function evalModel(ai: Ai, { id, output, temperature, shaped }: RoleModel): EvalModel {
  // The schema counts as text sent: the service may put it in the prompt.
  const bound: EvalModel["bound"] = (messages, schema) => inputBound([...messages.map((m) => m.content), JSON.stringify(schema)], messages.length + 1) + output;
  return {
    bound,
    async call(messages, schema) {
      // NFC, as the bound counts it.
      const sent = messages.map((m) => ({ role: m.role, content: m.content.normalize("NFC") }));
      const raw = await ai.run(id, { messages: sent, max_tokens: output, temperature, ...shaped(schema) });
      return { text: textOf(raw), tokens: settledTokens(raw, bound(messages, schema)) };
    },
  };
}
