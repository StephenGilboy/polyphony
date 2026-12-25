// Models that could join the chat's list as the default's backup (FU-1037).
// Visitors can't choose them: they are here so that a live run can measure
// them through the chat's own loop first. Each is confirmed as the chat's
// own models are (src/domain/chat/models.ts). The one that does best moves
// there, and the others go.
import type { CallableModel } from "../src/domain/chat/models.ts";

export interface Candidate extends CallableModel {
  /** How many calls a minute Workers AI allows an account, by the model's page. */
  readonly perMinute: number;
}

const OUTPUT = "Workers AI model page: max_completion_tokens is 'an upper bound for the number of tokens that can be generated'";

/** Read 2026-12-25. */
export const CANDIDATES: readonly [Candidate, ...Candidate[]] = [
  {
    callable: true,
    id: "@cf/google/gemma-4-26b-a4b-it",
    code: "gemma-26b",
    label: "Gemma 4 26B",
    options: { chat_template_kwargs: { enable_thinking: false } },
    perMinute: 300,
    confirmed: {
      tokenizer: "google/gemma-4-26B-A4B-it tokenizer.json: BPE over characters, a token for each byte of a character it doesn't know, and a space becomes one character that is itself a token, so a token covers at least one byte; chat_template.jinja reads enable_thinking",
      output: `${OUTPUT}; thinking is off`,
    },
  },
  {
    callable: true,
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    code: "deepseek-flash",
    label: "DeepSeek V4.1 Flash",
    options: { reasoning_effort: "none" },
    perMinute: 20,
    confirmed: {
      tokenizer: "deepseek-ai/DeepSeek-V4.1-Flash-1214 tokenizer.json: BPE, ByteLevel, no normalizer; chat_template.jinja turns thinking off for a reasoning_effort of none",
      output: `${OUTPUT}; reasoning_effort none is on its list, and thinking is off`,
    },
  },
];
