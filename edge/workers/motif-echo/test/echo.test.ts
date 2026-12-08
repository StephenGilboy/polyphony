// Echo over a real service binding (the pool's loopback to this Worker's
// EchoMotif entrypoint), as Cadence will call it: the staging project, with
// the testkit's TEST_KEY as the only configured verifying key (D-27).
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_KEY, testClaims } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { echoManifest } from "../src/domain/manifest.ts";
import { REFUSED, binding, claimsNow, nowSeconds, result, sign, text } from "./helpers.ts";

const echo = binding("EchoMotif");
const say = (t: string) => JSON.stringify({ text: t });
const PING = "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms";

/** Flips one character in the middle of a signed claims string. */
function tamper(signed: string): string {
  const i = Math.floor(signed.length / 3);
  const c = signed[i] === "A" ? "B" : "A";
  return signed.slice(0, i) + c + signed.slice(i + 1);
}

describe("manifest", () => {
  it("returns a ToolManifest for motif echo with two Tools, echo.hello and echo.say, each requiring echo:read", async () => {
    const m = JSON.parse(await echo.manifest());
    expect(m).toEqual(echoManifest(CONTRACT_VERSION));
    expect(m.motif).toBe("echo");
    expect(m.tools.map((t: { name: string; required_scope: string }) => [t.name, t.required_scope])).toEqual([
      ["echo.hello", "echo:read"],
      ["echo.say", "echo:read"],
    ]);
  });
});

describe("echo.hello and echo.say", () => {
  it("echo.hello, called with valid claims, returns the text content Hello, World!", async () => {
    expect(result(await echo.call(await sign(claimsNow()), "echo.hello", "{}"))).toEqual(text("Hello, World!"));
  });

  it("echo.say, called with valid claims for echo and Scope echo:read, returns its text unchanged as text content", async () => {
    const signed = await sign(claimsNow({ audience: "echo", scopes: ["echo:read"] }));
    for (const t of ["hello there", "  spaced  ", "", "Marco Polo", "naïve café ☕ 😀", "line one\nline two"]) {
      expect(result(await echo.call(signed, "echo.say", say(t)))).toEqual(text(t));
    }
  });

  it("echo.say answers Marco with Polo, ignoring case and surrounding whitespace", async () => {
    const signed = await sign(claimsNow());
    for (const t of ["Marco", "marco", "MARCO", "  mArCo\n"]) {
      expect(result(await echo.call(signed, "echo.say", say(t)))).toEqual(text("Polo"));
    }
  });

  it("echo.say answers ping with 64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms, ignoring case and surrounding whitespace", async () => {
    const signed = await sign(claimsNow());
    for (const t of ["ping", "PING", " Ping\t"]) {
      expect(result(await echo.call(signed, "echo.say", say(t)))).toEqual(text(PING));
    }
  });

  it("echoes any other text unchanged, including text that merely contains Marco or ping", async () => {
    const signed = await sign(claimsNow());
    for (const t of ["ping me", "pingpong", "Marco!", "Hello Marco"]) {
      expect(result(await echo.call(signed, "echo.say", say(t)))).toEqual(text(t));
    }
  });
});

describe("call refuses claims it can't trust, with the fixed refusal and no Tool run", () => {
  it("refuses unsigned claims", async () => {
    for (const unsigned of ["", JSON.stringify(claimsNow()), "a.b.c", btoa(JSON.stringify(claimsNow()))]) {
      expect(result(await echo.call(unsigned, "echo.hello", "{}"))).toEqual(REFUSED);
    }
  });

  it("refuses tampered claims", async () => {
    const signed = await sign(claimsNow());
    expect(result(await echo.call(tamper(signed), "echo.hello", "{}"))).toEqual(REFUSED);
    expect(result(await echo.call(`${signed}x`, "echo.hello", "{}"))).toEqual(REFUSED);
  });

  it("refuses expired claims", async () => {
    const now = nowSeconds();
    const expired = await sign(testClaims({ issued_at: now - 60, expires_at: now - 30 }));
    expect(result(await echo.call(expired, "echo.hello", "{}"))).toEqual(REFUSED);
  });

  it("refuses wrong-audience claims", async () => {
    const tonic = await sign(claimsNow({ audience: "tonic", scopes: ["tonic:read"] }));
    expect(result(await echo.call(tonic, "echo.hello", "{}"))).toEqual(REFUSED);
  });

  it("refuses claims from another issuer", async () => {
    const other = await sign(claimsNow({ issuer: "https://cadence.example.invalid/mcp" }));
    expect(result(await echo.call(other, "echo.hello", "{}"))).toEqual(REFUSED);
  });

  it("refuses claims without echo:read", async () => {
    const write = await sign(claimsNow({ scopes: ["echo:write"] }));
    expect(result(await echo.call(write, "echo.hello", "{}"))).toEqual(REFUSED);
    expect(result(await echo.call(write, "echo.say", say("Marco")))).toEqual(REFUSED);
  });
});

describe("call refuses arguments that do not match the input schema with InvalidArguments", () => {
  it.each([
    ["echo.say", "{}"],
    ["echo.say", '{"text":1}'],
    ["echo.say", '{"text":"x","extra":true}'],
    ["echo.say", "not json"],
    ["echo.say", "[]"],
    ["echo.hello", '{"text":"x"}'],
  ])("%s with %s", async (tool, args) => {
    expect(result(await echo.call(await sign(claimsNow()), tool, args))).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });
});

describe("security: a caller other than Cadence with a binding to Echo", () => {
  it("is refused when it calls without claims, and nothing runs", async () => {
    for (const none of ["", "null", "{}"]) {
      expect(result(await echo.call(none, "echo.say", say("Marco")))).toEqual(REFUSED);
    }
  });

  it("is refused when it calls with claims for another Motif, and nothing runs", async () => {
    const forTonic = await sign(claimsNow({ audience: "tonic", scopes: ["tonic:read"] }));
    expect(result(await echo.call(forTonic, "echo.say", say("Marco")))).toEqual(REFUSED);
  });
});

describe("security: Tool arguments containing HTML, script tags or control characters", () => {
  it("come back as plain text content, unchanged", async () => {
    const hostile = '<script>alert("x")</script><img src=x onerror=alert(1)>\u0000\u0007\u001b[31m\r\n‮\t';
    expect(result(await echo.call(await sign(claimsNow()), "echo.say", say(hostile)))).toEqual(text(hostile));
  });
});

describe("security: Tool arguments larger than 64 KiB", () => {
  const atBound = say("a".repeat(64 * 1024 - say("").length));

  it("are refused with InvalidArguments before any processing, even with no claims", async () => {
    const over = say("a".repeat(64 * 1024));
    const invalid = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
    expect(result(await echo.call(await sign(claimsNow()), "echo.say", over))).toEqual(invalid);
    expect(result(await echo.call("", "echo.say", over))).toEqual(invalid);
    expect(result(await echo.call(await sign(claimsNow()), "echo.say", say("é".repeat(32 * 1024))))).toEqual(invalid);
  });

  it("are accepted up to exactly 64 KiB", async () => {
    expect(new TextEncoder().encode(atBound).length).toBe(64 * 1024);
    const r = result(await echo.call(await sign(claimsNow()), "echo.say", atBound));
    expect(r.kind).toBe("ok");
  });
});

describe("security: valid claims for echo but a Tool name not in its manifest", () => {
  it("is refused with NotFound", async () => {
    const signed = await sign(claimsNow());
    for (const tool of ["echo.shout", "echo.Hello", "tonic.work_history"]) {
      expect(result(await echo.call(signed, tool, "{}"))).toEqual({ kind: "err", code: "not_found", message: "not found" });
    }
  });

  it("is refused without NotFound when the claims are not valid, so Tool names are no oracle", async () => {
    expect(result(await echo.call("", "echo.shout", "{}"))).toEqual(REFUSED);
  });
});

describe("security: claims signed by a key outside Echo's configured set", () => {
  it("are refused under an unknown key id", async () => {
    expect(result(await echo.call(await sign(claimsNow(), OTHER_TEST_KEY), "echo.hello", "{}"))).toEqual(REFUSED);
  });

  it("are refused when an attacker's key is labelled with a configured kid", async () => {
    expect(result(await echo.call(await sign(claimsNow(), OTHER_TEST_KEY, TEST_KEY.kid), "echo.hello", "{}"))).toEqual(REFUSED);
  });
});

describe("security: non-string RPC arguments, a lone surrogate or a __proto__ key", () => {
  it("are refused with InvalidArguments or refused, and the next call still answers", async () => {
    const signed = await sign(claimsNow());
    const invalid = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
    const cases: [unknown, unknown, unknown, unknown][] = [
      [1, "echo.hello", "{}", invalid],
      [signed, ["echo.hello"], "{}", invalid],
      [signed, "echo.say", { text: "Marco" }, invalid],
      [signed, "echo.say", undefined, invalid],
      [null, null, null, invalid],
      [signed, "echo.say", '{"text":"\ud800"}', invalid],
      [signed, "echo.say", '{"text":"\\udc00"}', invalid],
      [signed, "echo.say", '{"text":"Marco","__proto__":{"text":"x"}}', invalid],
      [`${signed}\ud800`, "echo.hello", "{}", REFUSED],
      [signed, "echo.hel\ud800lo", "{}", REFUSED],
      [signed, "echo.say", `{"text":${"[".repeat(20000)}${"]".repeat(20000)}}`, invalid],
    ];
    for (const [c, t, a, want] of cases) {
      expect(result(await echo.call(c, t, a))).toEqual(want);
      expect(result(await echo.call(signed, "echo.say", say("Marco")))).toEqual(text("Polo"));
    }
  });
});
