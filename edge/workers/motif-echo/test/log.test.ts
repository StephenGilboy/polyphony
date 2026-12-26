// Echo's log line and its configuration, through an EchoMotif made
// directly with a chosen env (the same class the binding reaches), with
// console.log captured.
import { OTHER_TEST_KEY, TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { EchoMotif } from "../src/index.ts";
import { type MotifRpc, REFUSED, callAs, claimsNow, keySet, logsOf, received, result, sign, text } from "./helpers.ts";

type Env = { POLYPHONY_ENVIRONMENT?: string; CADENCE_ISSUER?: string; CADENCE_VERIFYING_KEYS?: string };

const ctx = { waitUntil() {} };
const base = env as unknown as Env;
const GOOD_KEYS = keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x });

function echoWith(over: Partial<Record<keyof Env, string | undefined>> = {}): EchoMotif {
  const e: Record<string, unknown> = { POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: GOOD_KEYS };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete e[k];
    else e[k] = v;
  }
  return new EchoMotif(ctx, e as Env);
}

type Line = Record<string, unknown>;

async function oneLine(run: () => Promise<unknown>): Promise<{ line: Line; raw: string }> {
  const lines = await logsOf(run);
  expect(lines).toHaveLength(1);
  const raw = lines[0] ?? "";
  expect(raw).not.toContain("\n");
  return { line: JSON.parse(raw) as Line, raw };
}

const FIELDS = ["request_id", "worker", "environment", "subject", "grant_id", "motif", "tool", "outcome", "reason", "kid", "duration_ms"];

describe("the Worker logs one JSON line per call", () => {
  it("with request_id, subject, grant_id, motif, tool, outcome and duration_ms on success", async () => {
    // Cadence's request ids are UUIDs (crypto.randomUUID), the only kind the log writes.
    const claims = claimsNow({ request: "123e4567-e89b-42d3-a456-426614174000" });
    const args = JSON.stringify({ text: "a secret-ish sentence" });
    const signed = await sign(claims, received("echo.say", args));
    const echo = echoWith();
    const { line, raw } = await oneLine(() => echo.call(signed, "echo.say", args));
    expect(Object.keys(line).sort()).toEqual([...FIELDS].sort());
    expect(line).toMatchObject({
      request_id: claims.request,
      subject: claims.subject,
      grant_id: claims.grant,
      motif: "echo",
      tool: "echo.say",
      outcome: "ok",
      reason: null,
      kid: null,
    });
    expect(typeof line["duration_ms"]).toBe("number");
    expect(raw).not.toContain(signed);
    expect(raw).not.toContain("secret-ish");
    expect(raw).not.toContain(TEST_KEY.jwk.x);
    expect(raw).not.toContain(TEST_ISSUER);
  });

  it("with \"invalid\" for a verified request id that isn't a UUID", async () => {
    const { line } = await oneLine(() => callAs(echoWith(), claimsNow({ request: "not-a-uuid" }), "echo.say", JSON.stringify({ text: "hi" })));
    expect(line).toMatchObject({ request_id: "invalid", outcome: "ok" });
  });

  it("with the reason on a refusal, and never the claims string", async () => {
    const signed = await sign(claimsNow({ scopes: ["echo:write"] }), received("echo.hello", "{}"));
    const { line, raw } = await oneLine(() => echoWith().call(signed, "echo.hello", "{}"));
    expect(line).toMatchObject({ outcome: "refused", reason: "ScopeNotGranted", tool: "echo.hello" });
    expect(raw).not.toContain(signed);
    for (const part of signed.split(".")) if (part.length > 8) expect(raw).not.toContain(part);
  });

  it("names the Tool only when it is one of Echo's", async () => {
    const { line } = await oneLine(() => echoWith().call("", "<b>not.a.tool</b>\n", "{}"));
    expect(line["tool"]).toBe("unknown");
  });

  it("logs exactly one line for a call whose shape is refused", async () => {
    const { line } = await oneLine(() => (echoWith() as unknown as MotifRpc).call(1, 2, 3));
    expect(line).toMatchObject({ outcome: "invalid_arguments", tool: "unknown", subject: null });
  });
});

describe("security: claims with an unknown key id", () => {
  it("are refused and the log line holds the key id but not the claims string", async () => {
    const signed = await sign(claimsNow(), received("echo.hello", "{}"), OTHER_TEST_KEY);
    const { line, raw } = await oneLine(async () => {
      expect(result(await echoWith().call(signed, "echo.hello", "{}"))).toEqual(REFUSED);
    });
    expect(line).toMatchObject({ outcome: "refused", reason: "UnknownKey", kid: OTHER_TEST_KEY.kid });
    expect(raw).not.toContain(signed);
  });

  it("logs a kid only on UnknownKey", async () => {
    const signed = await sign(claimsNow(), received("echo.hello", "{}"), OTHER_TEST_KEY, TEST_KEY.kid);
    const { line } = await oneLine(() => echoWith().call(signed, "echo.hello", "{}"));
    expect(line).toMatchObject({ reason: "BadSignature", kid: null });
  });
});

describe("security: Tool arguments containing HTML, script tags or control characters", () => {
  it("never reach the log line, which stays one escaped JSON line", async () => {
    const hostile = '<script>alert(1)</script>\u0000\u001b[2J\r\n{"outcome":"ok"}';
    const { raw } = await oneLine(async () => {
      expect(await callAs(echoWith(), claimsNow(), "echo.say", JSON.stringify({ text: hostile }))).toEqual(text(hostile));
    });
    expect(raw).not.toContain("<script>");
    expect([...raw].some((c) => c.charCodeAt(0) < 0x20)).toBe(false);
    expect(raw).not.toContain("alert");
  });
});

describe("given no issuer or no verifying keys configured, or a key set Counterpoint refuses", () => {
  const cases: [string, Partial<Record<keyof Env, string | undefined>>, string][] = [
    ["no issuer", { CADENCE_ISSUER: undefined }, "config:missing-issuer"],
    ["an empty issuer", { CADENCE_ISSUER: "" }, "config:missing-issuer"],
    ["no verifying keys", { CADENCE_VERIFYING_KEYS: undefined }, "config:missing-keys"],
    ["keys that aren't a JWK Set", { CADENCE_VERIFYING_KEYS: "[1,2]" }, "config:malformed-keys"],
    ["an issuer Counterpoint refuses", { CADENCE_ISSUER: "not a url \u0001" }, "config:"],
    ["a weak key (all zero)", { CADENCE_VERIFYING_KEYS: keySet({ kid: "zero", x: "A".repeat(43) }) }, "config:"],
  ];

  it.each(cases)("with %s, every call is refused and the log names the problem, never the value", async (_name, over, reason) => {
    const echo = echoWith(over);
    for (const tool of ["echo.hello", "echo.say", "echo.nothing"]) {
      const { line, raw } = await oneLine(async () => {
        expect(await callAs(echo, claimsNow(), tool, '{"text":"x"}')).toEqual(REFUSED);
      });
      expect(String(line["reason"])).toMatch(new RegExp(`^${reason}`));
      for (const v of Object.values(over)) if (v) expect(raw).not.toContain(v);
    }
  });
});

describe("security: a verifying-key configuration holding a private key member or a non-Ed25519 key", () => {
  it.each([
    ["a private d", keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }).replace('"x"', `"d":"${TEST_KEY.jwk.d}","x"`), "config:private-key-member"],
    ["an X25519 key", JSON.stringify({ keys: [{ kty: "OKP", crv: "X25519", kid: "x1", x: TEST_KEY.jwk.x }] }), "config:not-ed25519"],
    ["an EC key", JSON.stringify({ keys: [{ kty: "EC", crv: "P-256", kid: "ec", x: "AAAA", y: "AAAA" }] }), "config:unexpected-member"],
  ])("(%s) loads no keys, refuses every call, and the log never holds the value", async (_name, keys, reason) => {
    const echo = echoWith({ CADENCE_VERIFYING_KEYS: keys });
    const { line, raw } = await oneLine(async () => {
      expect(await callAs(echo, claimsNow(), "echo.hello", "{}")).toEqual(REFUSED);
    });
    expect(line["reason"]).toBe(reason);
    expect(raw).not.toContain(TEST_KEY.jwk.d);
    expect(raw).not.toContain(TEST_KEY.jwk.x);
  });
});

describe("security: a verifying-key configuration that lists the same kid twice", () => {
  it("loads no keys and refuses every call", async () => {
    const keys = keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }, { kid: TEST_KEY.kid, x: OTHER_TEST_KEY.jwk.x });
    const echo = echoWith({ CADENCE_VERIFYING_KEYS: keys });
    for (const key of [TEST_KEY, OTHER_TEST_KEY]) {
      const { line } = await oneLine(async () => {
        expect(result(await echo.call(await sign(claimsNow(), received("echo.hello", "{}"), key, TEST_KEY.kid), "echo.hello", "{}"))).toEqual(REFUSED);
      });
      expect(line["reason"]).toBe("config:duplicate-kid");
    }
  });
});

describe("given a configuration that can't be read once", () => {
  it("refuses that call, says so in the log, and answers the next one", async () => {
    let reads = 0;
    const e = Object.defineProperty({ POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: TEST_ISSUER } as Env, "CADENCE_VERIFYING_KEYS", {
      get: () => {
        if (++reads === 1) throw new Error("not yet");
        return GOOD_KEYS;
      },
    });
    const echo = new EchoMotif(ctx, e);
    const { line } = await oneLine(async () => {
      expect(await callAs(echo, claimsNow(), "echo.hello", "{}")).toEqual(REFUSED);
    });
    expect(line).toMatchObject({ outcome: "refused", reason: "config:exception" });
    expect(await callAs(echo, claimsNow(), "echo.hello", "{}")).toEqual(text("Hello, World!"));
  });
});

describe("security: Echo's key set comes only from its configuration", () => {
  it("refuses claims signed by a key that is not configured, even when the binding's own env has it", async () => {
    // Configured with OTHER_TEST_KEY only: TEST_KEY's claims are refused.
    const echo = echoWith({ CADENCE_VERIFYING_KEYS: keySet({ kid: OTHER_TEST_KEY.kid, x: OTHER_TEST_KEY.jwk.x }) });
    const { line } = await oneLine(async () => {
      expect(await callAs(echo, claimsNow(), "echo.hello", "{}")).toEqual(REFUSED);
    });
    expect(line).toMatchObject({ reason: "UnknownKey", kid: TEST_KEY.kid });
    expect(base.CADENCE_VERIFYING_KEYS).toBe(GOOD_KEYS);
  });
});

describe("security: Echo running in production, or anywhere but exactly local or staging", () => {
  it.each([["production"], [undefined], [""], ["Production"], ["STAGING"], [" staging"], ["staging "], ["prod"]])(
    "with POLYPHONY_ENVIRONMENT %j, refuses otherwise valid claims",
    async (environment) => {
      const echo = echoWith({ POLYPHONY_ENVIRONMENT: environment });
      const { line } = await oneLine(async () => {
        expect(await callAs(echo, claimsNow(), "echo.hello", "{}")).toEqual(REFUSED);
      });
      expect(line).toMatchObject({ outcome: "refused", reason: "environment", subject: null });
    },
  );

  it("serves local and staging", async () => {
    for (const environment of ["local", "staging"]) {
      expect(await callAs(echoWith({ POLYPHONY_ENVIRONMENT: environment }), claimsNow(), "echo.hello", "{}")).toEqual(text("Hello, World!"));
    }
  });
});
