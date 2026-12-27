// A fault of the core's own while Fugue builds its configuration: Fugue says
// that it may pass, so the next call builds it again, where it used to refuse
// every call until its isolate ended (KIT-0002). In a file of its own,
// because it replaces the module.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_TEXT } from "./fixtures/config.ts";
import { call, fugueWith, reset } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

type Step = "loadConfig" | "createIndexVerifyingKeys" | "createKeys";
const fault = vi.hoisted(() => {
  // The set-up file has loaded the Worker already: load it again, with the module below.
  vi.resetModules();
  return { at: "", left: 0, builds: 0 };
});
vi.mock("@polyphony/fugue", async (original) => {
  const real = await original<typeof import("@polyphony/fugue")>();
  const failing = <A extends unknown[], R>(step: Step, f: (...args: A) => R) => (...args: A): R => {
    if (step === "loadConfig") fault.builds++;
    return fault.at === step && fault.left-- > 0 ? ({ ok: false, error: { type: "Internal" } } as R) : f(...args);
  };
  return { ...real, loadConfig: failing("loadConfig", real.loadConfig), createIndexVerifyingKeys: failing("createIndexVerifyingKeys", real.createIndexVerifyingKeys), createKeys: failing("createKeys", real.createKeys) };
});

beforeEach(async () => {
  await reset();
  Object.assign(fault, { at: "", left: 0, builds: 0 });
});

const reasonsOf = (lines: string[]) => lines.map((l) => (JSON.parse(l) as { reason: unknown }).reason);

describe("given the core fails once while the configuration is built", () => {
  it.each<[Step, string]>([
    ["loadConfig", "config:fugue-config:Internal"],
    ["createIndexVerifyingKeys", "config:index-keys:Internal"],
    ["createKeys", "config:fugue-keys:Internal"],
  ])("in %s, the call is refused as %s and the next one is answered", async (at, reason) => {
    Object.assign(fault, { at, left: 1 });
    const m = fugueWith();
    const lines = await logsOf(async () => {
      expect(await call(m, "fugue.drafts")).toEqual(REFUSED);
      for (let i = 0; i < 2; i++) await call(m, "fugue.latest");
    });
    const [first, ...rest] = reasonsOf(lines);
    expect(first).toBe(reason);
    for (const r of rest) expect(String(r)).not.toMatch(/^config:/);
    expect(fault.builds).toBe(2);
  });
});

describe("security: given a configuration that can't be right", () => {
  it.each<[string, string, unknown, RegExp]>([
    ["no config", "FUGUE_CONFIG", undefined, /^config:missing-fugue-config$/],
    ["a config the core refuses", "FUGUE_CONFIG", CONFIG_TEXT.replace("{", '{"secret_word":1,'), /^config:fugue-config:(?!Internal)[A-Z]\w+$/],
    ["cursor keys that aren't", "FUGUE_CURSOR_KEYS", '{"secret_word":1}', /^config:malformed-cursor-keys$/],
  ])("with %s, every call is refused by the problem's name, never its value, and it is built once", async (_what, name, value, reason) => {
    let reads = 0;
    const m = fugueWith();
    Object.defineProperty((m as unknown as { env: object }).env, name, { get: () => (reads++, value) });
    const lines = await logsOf(async () => {
      for (let i = 0; i < 2; i++) expect(await call(m, "fugue.latest")).toEqual(REFUSED);
    });
    expect(lines).toHaveLength(2);
    for (const r of reasonsOf(lines)) expect(r).toMatch(reason);
    expect(lines.join()).not.toContain("secret_word");
    expect(reads).toBe(1);
  });
});
