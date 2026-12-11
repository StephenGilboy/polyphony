// OPS-0004 security 1: mail carrying a visitor's email, a token and a
// Sign-in link, a request carrying a token, and a failing fetch leave none
// of them in any log line (console.log and console.error captured).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type CaptureEnv, createCapture } from "../../src/index.ts";
import { HOST, SIGN_IN, incoming, rawMail } from "../fixtures/mail.ts";

const EMAIL = "visitor.someone@example.test";
// Built in parts, so the secrets scan never takes a test value for a key.
const TOKEN = ["Qk3mX9_pL2vR8sT1", "uW4yZ6aB0cD5eF7g", "H-iJ8kL9mN0"].join("");
const LINK = `https://${HOST}/sign-in/complete?code=${TOKEN}`;
const captureEnv = env as unknown as CaptureEnv;

async function everyLine(run: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
  const lines: string[] = [];
  const original = { log: console.log, error: console.error };
  console.log = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    await run();
  } finally {
    console.log = original.log;
    console.error = original.error;
  }
  for (const l of lines) for (const banned of [EMAIL, TOKEN, SIGN_IN, HOST, "example.test"]) expect(l).not.toContain(banned);
  return lines.map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("security: mail and requests carrying an email, a token or a Sign-in link", () => {
  it("log one line each, with only the outcome and a fixed reason", async () => {
    const worker = createCapture({ fetchCerts: async () => "{}" });
    const lines = await everyLine(async () => {
      await worker.email(incoming(rawMail({ text: `From ${EMAIL}: ${LINK}\r\n` })).message, captureEnv);
      await worker.email(incoming(rawMail({ text: `${EMAIL} ${TOKEN}\r\n` })).message, captureEnv);
      await worker.fetch(new Request(`https://${HOST}/take?t=${TOKEN}`, { headers: { "cf-access-jwt-assertion": TOKEN, from: EMAIL } }), captureEnv);
    });
    expect(lines).toMatchObject([
      { worker: "mail-capture", outcome: "stored", reason: null },
      { outcome: "refused", reason: "no_link" },
      { outcome: "answered" },
    ]);
  });

  it("when storing throws with them in its message, log outcome error and only its class, and refuse for now", async () => {
    const worker = createCapture({
      fetchCerts: async () => "{}",
      now: () => {
        throw new TypeError(`${EMAIL} ${TOKEN} ${SIGN_IN}`);
      },
    });
    const lines = await everyLine(async () => {
      await expect(worker.email(incoming(rawMail({ text: `${LINK}\r\n` })).message, captureEnv)).rejects.toThrow(/^mail-capture: temporary refusal$/);
    });
    expect(lines).toMatchObject([{ worker: "mail-capture", outcome: "error", error: "TypeError" }]);
  });
});
