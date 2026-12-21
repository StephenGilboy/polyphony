// OVT-0005 PR 2: the model list (D-85). Only callable Workers AI models can
// be chosen; disabled entries and other providers' ids are refused; each
// callable model runs with thinking off and records where its tokenizer and
// output bound were confirmed.
import { describe, expect, it } from "vitest";
import { CALLABLE_CODES, CHAT_MODELS, DEFAULT_MODEL, PARKED_CODES, PARKED_MODELS, callableModel } from "../../src/domain/chat/models.ts";

describe("given the chat's model list (acceptance 5)", () => {
  it("then two to four Workers AI models are callable, the fast one is the default, and other providers are shown disabled", () => {
    const callable = CHAT_MODELS.filter((m) => m.callable);
    expect(callable.length).toBeGreaterThanOrEqual(2);
    expect(callable.length).toBeLessThanOrEqual(4);
    for (const m of callable) expect(m.id).toMatch(/^@cf\//);
    expect(callableModel(DEFAULT_MODEL)?.label).toContain("fast");
    expect(CHAT_MODELS.filter((m) => !m.callable).map((m) => m.label)).toEqual(["Claude", "GPT", "Gemini"]);
    expect(CALLABLE_CODES).toEqual(["glm-flash", "qwen-27b"]);
  });

  it("then a parked model is neither shown nor callable, and its code can't clash with a listed one (FU-829)", () => {
    expect(PARKED_CODES).toEqual(["nemotron-super"]);
    for (const m of PARKED_MODELS) {
      expect(callableModel(m.id)).toBeNull();
      expect(CHAT_MODELS.some((c) => c.code === m.code || c.label === m.label)).toBe(false);
    }
  });

  it("then every callable model runs with thinking off and says where its bounds were confirmed", () => {
    for (const m of CHAT_MODELS) {
      if (!m.callable) continue;
      expect(m.options).toEqual({ chat_template_kwargs: { enable_thinking: false } });
      expect(m.confirmed.tokenizer).toMatch(/ByteLevel/);
      expect(m.confirmed.output).toMatch(/max_completion_tokens/);
    }
  });

  it.each([
    ["a disabled entry's code", "claude"],
    ["a third-party model id", "anthropic/claude-opus-5-5"],
    ["another provider's id", "openai/gpt-5"],
    ["a Workers AI model not in the list", "@cf/meta/llama-4-scout-17b-16e-instruct"],
    ["a code word instead of an id", "glm-flash"],
    ["an id in another case", "@CF/zai-org/glm-4.7-flash"],
    ["a number", 1],
    ["nothing", null],
  ])("security: then %s is refused (security 11)", (_label, choice) => {
    expect(callableModel(choice)).toBeNull();
  });

  it("then each callable id is chosen as itself", () => {
    for (const m of CHAT_MODELS) if (m.callable) expect(callableModel(m.id)).toBe(m);
  });
});
