// OPS-0004 security 1: a call carrying a visitor's email and a token, and a
// failure whose message holds them, leave neither in any log line
// (console.log and console.error captured).
import { beforeEach, describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { MOTIF, fugueManifest } from "../src/domain/manifest.ts";
import { type Env, handleCall } from "../src/shell/motif.ts";
import { base, fugueClaims, fugueWith, reset, signedClaims } from "./fixtures/world.ts";
import { callAs, received } from "./helpers.ts";

beforeEach(reset);

const EMAIL = "visitor.someone@example.test";
// Built in parts, so the secrets scan never takes a test value for a key.
const TOKEN = ["Qk3mX9_pL2vR8sT1", "uW4yZ6aB0cD5eF7g", "H-iJ8kL9mN0"].join("");

async function everyLine(run: () => Promise<unknown>): Promise<{ stream: string; text: string }[]> {
  const lines: { stream: string; text: string }[] = [];
  const original = { log: console.log, error: console.error };
  console.log = (...a: unknown[]) => void lines.push({ stream: "log", text: a.map(String).join(" ") });
  console.error = (...a: unknown[]) => void lines.push({ stream: "error", text: a.map(String).join(" ") });
  try {
    await run();
  } finally {
    console.log = original.log;
    console.error = original.error;
  }
  return lines;
}

const leaks = (text: string | undefined): string[] => [EMAIL, TOKEN, "example.test"].filter((b) => (text ?? "").includes(b));

describe("security: a request carrying an email and a token", () => {
  it("logs neither, whatever argument or Tool name carries them", async () => {
    const m = fugueWith();
    // An address can't be a Tool name, so no claims name it: it is sent with claims for another Tool.
    const other = await signedClaims("fugue.latest", "{}");
    const lines = await everyLine(async () => {
      await callAs(m, fugueClaims(), "fugue.search", JSON.stringify({ words: `${EMAIL} ${TOKEN}` }));
      await callAs(m, fugueClaims(), "fugue.read", JSON.stringify({ slug: TOKEN }));
      await m.call(other, `${EMAIL}.${TOKEN}`, "{}");
      await m.call(TOKEN, "fugue.latest", "{}");
    });
    expect(lines).toHaveLength(4);
    for (const { text } of lines) expect(leaks(text)).toEqual([]);
  });

  it("when a Tool throws with them in its message, logs outcome error and only the error's class", async () => {
    const env = { ...base, POLYPHONY_ENVIRONMENT: "staging" } as unknown as Env;
    const runTool = (): Promise<never> => Promise.reject(new RangeError(`${EMAIL} ${TOKEN}`));
    const signed = await signedClaims("fugue.latest", "{}");
    const lines = await everyLine(() => handleCall({ motif: MOTIF, manifest: fugueManifest, parseArgs, runTool }, env, signed, received("fugue.latest", "{}")));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.stream).toBe("error");
    expect(JSON.parse(lines[0]?.text ?? "")).toMatchObject({ outcome: "error", error: "RangeError", reason: "exception", motif: "fugue" });
    expect(leaks(lines[0]?.text)).toEqual([]);
  });
});
