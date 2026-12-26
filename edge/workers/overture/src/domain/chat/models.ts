// The chat's model list (D-85, D-454, OVT-0005 PR 2). Pure, reviewed like code.
// Callable entries are Workers AI models with Tool calling; the others are
// shown disabled and can never be chosen, so no call ever goes to another
// provider. A visitor chooses by the model's id; anything not callable here
// is refused before the cap or any call.
//
// The cap's input bound (cap.ts) holds only for a byte-level tokenizer fed
// NFC text, and its output bound only when `max_completion_tokens` bounds
// every token the model generates. Each callable entry records where that
// was confirmed (read 2026-12-18); a model that can't be confirmed is not
// callable. Thinking is turned off, through the chat template or the
// model's own setting, so a turn spends no reasoning tokens at all.

export interface CallableModel {
  readonly callable: true;
  /** The Workers AI model id, which the page sends. */
  readonly id: string;
  /** The model's code word: its cap's key in CHAT and its part of a log reason. */
  readonly code: string;
  readonly label: string;
  /** Sent with every call to this model (PR 4): how its thinking is turned off. */
  readonly options: { readonly chat_template_kwargs: { readonly enable_thinking: false } } | { readonly reasoning_effort: "none" };
  /** The calls a minute Workers AI allows the account, where the model's page sets fewer than usual: the evals keep to it. */
  readonly perMinute?: number;
  /** Where the tokenizer and the output bound were confirmed. */
  readonly confirmed: { readonly tokenizer: string; readonly output: string };
}

export interface DisabledModel {
  readonly callable: false;
  readonly code: string;
  readonly label: string;
  readonly provider: string;
}

export type ChatModel = CallableModel | DisabledModel;

const NO_THINKING = { chat_template_kwargs: { enable_thinking: false } } as const;
const OUTPUT = "Workers AI model page: max_completion_tokens is 'an upper bound for the number of tokens that can be generated'; thinking is off";

export const CHAT_MODELS: readonly ChatModel[] = [
  {
    callable: true,
    id: "@cf/qwen/qwen3.8-27b",
    code: "qwen-27b",
    label: "Qwen 3.8 27B",
    options: NO_THINKING,
    confirmed: { tokenizer: "Qwen/Qwen3.8-27B tokenizer.json: BPE, ByteLevel, NFC normalizer; chat_template.jinja reads enable_thinking", output: OUTPUT },
  },
  {
    callable: true,
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    code: "deepseek-flash",
    label: "DeepSeek V4.1 Flash",
    options: { reasoning_effort: "none" },
    perMinute: 20,
    confirmed: {
      tokenizer: "deepseek-ai/DeepSeek-V4.1-Flash-1214 tokenizer.json: BPE, ByteLevel, no normalizer; chat_template.jinja turns thinking off for a reasoning_effort of none (read 2026-12-25)",
      output: OUTPUT,
    },
  },
  { callable: false, code: "claude", label: "Claude", provider: "Anthropic" },
  { callable: false, code: "gpt", label: "GPT", provider: "OpenAI" },
  { callable: false, code: "gemini", label: "Gemini", provider: "Google" },
];

/**
 * Models taken off the list for now: not shown, never called. Each was
 * callable, so the deployed CHAT may still carry its cap; Overture accepts
 * and ignores that cap, so parking or unparking a model needs no config
 * change. Nemotron 3 Super ended every staging turn "failed" (FU-829). GLM
 * 4.7 Flash was the first default; the Owner chose Qwen instead (FU-832).
 */
export const PARKED_MODELS: readonly CallableModel[] = [
  {
    callable: true,
    id: "@cf/zai-org/glm-4.7-flash",
    code: "glm-flash",
    label: "GLM 4.7 Flash",
    options: NO_THINKING,
    confirmed: { tokenizer: "zai-org/GLM-4.7-Flash tokenizer.json: BPE, ByteLevel, no normalizer; chat_template.jinja reads enable_thinking", output: OUTPUT },
  },
  {
    callable: true,
    id: "@cf/nvidia/nemotron-3-120b-a12b",
    code: "nemotron-super",
    label: "Nemotron 3 Super",
    options: NO_THINKING,
    confirmed: {
      tokenizer: "nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16 tokenizer.json: BPE, ByteLevel, no normalizer; Workers AI documents enable_thinking in chat_template_kwargs",
      output: OUTPUT,
    },
  },
];

/** The parked models' code words: a cap for one is allowed in CHAT and ignored. */
export const PARKED_CODES: readonly string[] = PARKED_MODELS.map((m) => m.code);

/** The default choice: the model that did best in our own checks (D-454). */
export const DEFAULT_MODEL = "@cf/qwen/qwen3.8-27b";

/** The callable models' code words, each of which needs a cap in CHAT. */
export const CALLABLE_CODES: readonly string[] = CHAT_MODELS.filter((m) => m.callable).map((m) => m.code);

/** The callable model a visitor chose by id, or null: unknown, disabled, another provider's, or not a string. */
export function callableModel(choice: unknown): CallableModel | null {
  if (typeof choice !== "string") return null;
  return CHAT_MODELS.find((m): m is CallableModel => m.callable && m.id === choice) ?? null;
}
