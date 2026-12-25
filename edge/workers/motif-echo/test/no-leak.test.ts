// OPS-0004 security 1: a call carrying a visitor's email and a token, and a
// Tool that throws with them in its message, leave neither in any log line
// (console.log and console.error captured).
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { MOTIF, echoManifest } from "../src/domain/manifest.ts";
import { runTool } from "../src/domain/tools.ts";
import { type Env, handleCall } from "../src/shell/motif.ts";
import { claimsNow, keySet, received, sign } from "./helpers.ts";

const EMAIL = "visitor.someone@example.test";
// Built in parts, so the secrets scan never takes a test value for a key.
const TOKEN = ["Qk3mX9_pL2vR8sT1", "uW4yZ6aB0cD5eF7g", "H-iJ8kL9mN0"].join("");
const ENV: Env = { POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }) };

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

describe("security: a request carrying an email and a token", () => {
  it("logs neither, whatever argument or Tool name carries them", async () => {
    const said = received("echo.say", JSON.stringify({ text: `${EMAIL} ${TOKEN}` }));
    const signed = await sign(claimsNow(), said);
    const lines = await everyLine(async () => {
      await handleCall({ motif: MOTIF, manifest: echoManifest, parseArgs, runTool }, ENV, signed, said);
      await handleCall({ motif: MOTIF, manifest: echoManifest, parseArgs, runTool }, ENV, signed, received(`${EMAIL}.${TOKEN}`, "{}"));
      await handleCall({ motif: MOTIF, manifest: echoManifest, parseArgs, runTool }, ENV, TOKEN, received("echo.hello", "{}"));
    });
    expect(lines).toHaveLength(3);
    for (const { text } of lines) for (const banned of [EMAIL, TOKEN, "example.test"]) expect(text).not.toContain(banned);
  });

  it("when the Tool throws with them in its message, logs outcome error and only the error's class", async () => {
    const throwing = { motif: MOTIF, manifest: echoManifest, parseArgs, runTool: () => { throw new TypeError(`${EMAIL} ${TOKEN}`); } };
    const said = received("echo.say", JSON.stringify({ text: "hi" }));
    const s = await sign(claimsNow(), said);
    const lines = await everyLine(() => handleCall(throwing, ENV, s, said));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.stream).toBe("error");
    expect(JSON.parse(lines[0]?.text ?? "")).toMatchObject({ outcome: "error", error: "TypeError", reason: "exception", motif: "echo" });
    for (const banned of [EMAIL, TOKEN, "example.test"]) expect(lines[0]?.text).not.toContain(banned);
  });
});
