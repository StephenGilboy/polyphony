// A fault of the core's own while it checks the Library config: Repertoire
// says that it may pass, so the next call builds the configuration again,
// where it used to refuse every call until its isolate ended (KIT-0002). In
// a file of its own, because it replaces the module.
import { beforeEach, expect, it, vi } from "vitest";
import { TOOL_THEMES } from "../src/domain/manifest.ts";
import { TEST_CONFIG } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { reset } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

const fault = vi.hoisted(() => {
  // The set-up file has loaded the Worker already: load it again, with the module below.
  vi.resetModules();
  return { left: 0, checks: 0 };
});
vi.mock("@polyphony/repertoire", async (original) => {
  const real = await original<typeof import("@polyphony/repertoire")>();
  return {
    ...real,
    checkConfig: (...args: Parameters<typeof real.checkConfig>) => {
      fault.checks++;
      return fault.left-- > 0 ? { ok: false, error: { type: "Internal" } } : real.checkConfig(...args);
    },
  };
});

beforeEach(async () => {
  await reset();
  fault.left = 0;
  fault.checks = 0;
});

const reasonsOf = (lines: string[]) => lines.map((l) => (JSON.parse(l) as { reason: unknown }).reason);

it("given it fails once, the call is refused with its name in the log, and the next one is answered", async () => {
  const env = envWith();
  fault.left = 1;
  const lines = await logsOf(async () => {
    expect(await direct(env, TOOL_THEMES, {})).toEqual(REFUSED);
    expect((await direct(env, TOOL_THEMES, {})).kind).toBe("ok");
    expect((await direct(env, TOOL_THEMES, {})).kind).toBe("ok");
  });
  expect(reasonsOf(lines)).toEqual(["config:repertoire-config:Internal", null, null]);
  expect(fault.checks).toBe(2);
});

it.each<[string, string | undefined, RegExp]>([
  ["missing", undefined, /^config:missing-repertoire-config$/],
  ["one the core refuses", TEST_CONFIG.replace("{", '{"secret_word":1,'), /^config:repertoire-config:(?!Internal)[A-Z]\w+$/],
])("security: given a Library config that is %s, every call is refused by the problem's name, never its value, and it is read once", async (_what, value, reason) => {
  let reads = 0;
  const env = Object.defineProperty(envWith(), "REPERTOIRE_CONFIG", { get: () => (reads++, value) });
  const lines = await logsOf(async () => {
    for (let i = 0; i < 2; i++) expect(await direct(env, TOOL_THEMES, {})).toEqual(REFUSED);
  });
  expect(lines).toHaveLength(2);
  for (const r of reasonsOf(lines)) expect(r).toMatch(reason);
  expect(lines.join()).not.toContain("secret_word");
  expect(reads).toBe(1);
});
