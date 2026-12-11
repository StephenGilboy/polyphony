// The shared logger (OPS-0004, D-305): every field holds only its kind, so
// no visitor value has a field to land in.
import type { LoggableKid, VerifiedClaims } from "@polyphony/counterpoint";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COUNT_NAMES, type Fields, logger } from "../src/index.ts";

let lines: { stream: "log" | "error"; text: string }[] = [];
const original = { log: console.log, error: console.error };
beforeEach(() => {
  lines = [];
  console.log = (...a: unknown[]) => void lines.push({ stream: "log", text: a.map(String).join(" ") });
  console.error = (...a: unknown[]) => void lines.push({ stream: "error", text: a.map(String).join(" ") });
});
afterEach(() => {
  console.log = original.log;
  console.error = original.error;
});

// Stands in for Tonic's ProfileVersion brand (the logger takes the Worker's own).
declare const versionBrand: unique symbol;
type ProfileVersion = string & { readonly [versionBrand]: true };

const SUBJECT = "A".repeat(42) + "E";
const REQUEST = "123e4567-e89b-42d3-a456-426614174000";
// Stands in for Counterpoint's isVerifiedClaims (tested there and through
// the Motifs' logs): only objects `verified()` made are accepted.
const minted = new WeakSet<object>();
const isVerified = (v: unknown): boolean => typeof v === "object" && v !== null && minted.has(v);
const claimsOf = (over: Partial<Record<"request" | "subject" | "grant", unknown>> = {}) => ({ claims: { request: REQUEST, subject: SUBJECT, grant: "grant-1", ...over } });
const verified = (over: Partial<Record<"request" | "subject" | "grant", unknown>> = {}): VerifiedClaims => {
  const c = claimsOf(over);
  minted.add(c);
  return c as unknown as VerifiedClaims;
};

const log = () => logger({ worker: "motif-echo", environment: "staging", outcomes: ["ok", "refused"] as const, names: ["echo", "echo.say"], verified: isVerified });
const only = (): Record<string, unknown> => {
  expect(lines).toHaveLength(1);
  expect(lines[0]?.text).not.toContain("\n");
  return JSON.parse(lines[0]?.text ?? "") as Record<string, unknown>;
};

describe("a logged event", () => {
  it("carries the request id, Worker, environment and outcome, then its fields", () => {
    log().event("ok", { claims: verified(), motif: "echo", tool: "echo.say", reason: null, kid: null, duration_ms: 3 });
    expect(only()).toEqual({
      request_id: REQUEST,
      worker: "motif-echo",
      environment: "staging",
      outcome: "ok",
      subject: SUBJECT,
      grant_id: "grant-1",
      motif: "echo",
      tool: "echo.say",
      reason: null,
      kid: null,
      duration_ms: 3,
    });
  });

  it("writes the chat Subject as chat", () => {
    log().event("ok", { claims: verified({ subject: "chat" }) });
    expect(only()).toMatchObject({ subject: "chat", request_id: REQUEST, grant_id: "grant-1" });
  });

  it("writes \"invalid\" for a claims request id that isn't a UUID, and a Subject without a SubjectId's last character", () => {
    log().event("ok", { claims: verified({ request: "req-1", subject: "A".repeat(42) + "B" }) });
    expect(only()).toMatchObject({ request_id: "invalid", subject: "invalid", grant_id: "grant-1" });
  });

  it("writes \"invalid\" for every id of claims Counterpoint didn't verify, or when the Worker gave no check", () => {
    log().event("ok", { claims: claimsOf() as unknown as VerifiedClaims });
    logger({ worker: "w", environment: "staging", outcomes: ["ok"] as const }).event("ok", { claims: verified() });
    for (const { text } of lines) expect(JSON.parse(text)).toMatchObject({ request_id: "invalid", subject: "invalid", grant_id: "invalid" });
    expect(lines).toHaveLength(2);
  });

  it("writes unknown for a Tool the Worker doesn't list, when the Worker says so", () => {
    log().event("ok", { tool: "unknown" });
    expect(only()).toMatchObject({ tool: "unknown" });
  });

  it("writes a problem line through console.error, for Workers Issues", () => {
    log().problem("refused", { reason: "config:MCP_URL" });
    expect(lines[0]?.stream).toBe("error");
    expect(only()).toMatchObject({ outcome: "refused", reason: "config:MCP_URL" });
  });

  it("writes null ids when there are no claims yet, and the platform's UUID when given", () => {
    log().event("refused", { claims: null, request_id: "123e4567-e89b-42d3-a456-426614174000" });
    expect(only()).toMatchObject({ request_id: "123e4567-e89b-42d3-a456-426614174000", subject: null, grant_id: null });
  });

  it("drops a key it doesn't know and counts it", () => {
    log().event("ok", { motif: "echo", email: "someone@example.test", ip: "192.0.2.1" } as unknown as Fields);
    const line = only();
    expect(line["dropped"]).toBe(2);
    expect(JSON.stringify(line)).not.toMatch(/example\.test|192\.0\.2\.1|email|"ip"/);
  });

  it("writes \"invalid\" for an outcome, name, number or environment that fails its kind", () => {
    logger({ worker: "w", environment: "prod", outcomes: ["ok"] as const, names: ["echo"] }).event("nope" as "ok", {
      motif: "other",
      status: 42,
      duration_ms: -1,
      count: 1.5,
      reason: "has space",
    });
    expect(only()).toMatchObject({ environment: "invalid", outcome: "invalid", motif: "invalid", status: "invalid", duration_ms: "invalid", count: "invalid", reason: "invalid" });
  });

  it("takes code words and empty parts in a reason, and a parser path only where the Worker allows it", () => {
    const tonic = logger({ worker: "motif-tonic", environment: "local", outcomes: ["unavailable"] as const, paths: true });
    tonic.event("unavailable", { reason: "parse:experience[0].title:too_long" });
    tonic.event("unavailable", { reason: "parse::not_canonical" });
    log().event("refused", { reason: "parse:experience[0].title:too_long" });
    log().event("refused", { reason: "config:index-keys:UnknownKey" });
    log().event("refused", { reason: "config:MCP_URL:E_NO_SITE" });
    expect(lines.map((l) => (JSON.parse(l.text) as Record<string, unknown>)["reason"])).toEqual([
      "parse:experience[0].title:too_long",
      "parse::not_canonical",
      "invalid",
      "config:index-keys:UnknownKey",
      "config:MCP_URL:E_NO_SITE",
    ]);
  });

  it("writes every count, each a non-negative integer", () => {
    log().event("ok", { counts: { items: 2, hits: 1, appended: 0, synced: -3 } });
    expect(only()["counts"]).toEqual({ items: 2, hits: 1, appended: 0, synced: "invalid" });
  });
});

describe("security: an entry point's catch", () => {
  it("writes outcome error and only the error's class to console.error, never its message", () => {
    log().error(new TypeError("token AAAA someone@example.test"), { claims: null });
    expect(lines[0]?.stream).toBe("error");
    expect(only()).toMatchObject({ outcome: "error", error: "TypeError", subject: null });
    expect(lines[0]?.text).not.toMatch(/token|example/);
  });

  it("writes \"other\" for a class of its own or a thrown non-error", () => {
    class LeakyError extends Error {}
    log().error(new LeakyError("x"));
    log().error("someone@example.test");
    expect(lines.map((l) => (JSON.parse(l.text) as Record<string, unknown>)["error"])).toEqual(["other", "other"]);
  });
});

// Every field is fed every hostile value, claims Counterpoint didn't verify
// included. Two routes take a base64url value by shape, so only they may
// write a value back, and only one that has that field's shape: a SubjectId
// or Grant id inside claims Counterpoint verified (it checked the signature
// over them), and a ProfileVersion, which only Tonic's SHA-256 digest makes
// (its brand) and which no runtime check can tell from other base64url of
// its shape. A hostile value of any other shape must never appear, so a
// missing shape check fails here.
// Built in parts, so the secrets scan never takes a test value for a key.
const TOKEN = ["Qk3mX9_pL2vR8sT1", "uW4yZ6aB0cD5eF7g", "H-iJ8kL9mN0"].join("");
const HOSTILE = ["SECRET_" + TOKEN.toUpperCase().replace(/-/g, "_"), "192.0.2.44", "2001:db8::7", "fe80::ab", "FE80::AB:cafe", "be:ef::face", "https://staging.example.test/oauth/link?t=" + TOKEN, "someone.else@example.test", TOKEN];

function randomText(seed: number): string {
  let x = seed;
  const next = () => (x = (x * 1103515245 + 12345) % 2 ** 31);
  const chars = Array.from({ length: 4 + (next() % 40) }, () => String.fromCharCode(32 + (next() % 95)));
  return `${chars.join("")} ${seed}`; // a space: text, never a code word
}

// The ids.rs shapes, written out here so the test doesn't share the logger's own patterns.
const SUBJECT_SHAPE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const GRANT_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION_SHAPE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
type Feed = { readonly feed: (v: unknown) => Fields<ProfileVersion>; readonly mayEcho?: Readonly<Record<string, RegExp>> };
const FIELD_FEEDS: Feed[] = [
  { feed: (v) => ({ claims: verified({ request: v, subject: v, grant: v }) }), mayEcho: { subject: SUBJECT_SHAPE, grant_id: GRANT_SHAPE } },
  { feed: (v) => ({ claims: claimsOf({ request: v, subject: v, grant: v }) as unknown as VerifiedClaims }) },
  { feed: (v) => ({ request_id: v as string }) },
  { feed: (v) => ({ kid: v as LoggableKid }) },
  { feed: (v) => ({ motif: v as string }) },
  { feed: (v) => ({ tool: v as string }) },
  { feed: (v) => ({ reason: v as string }) },
  { feed: (v) => ({ status: v as number }) },
  { feed: (v) => ({ duration_ms: v as number }) },
  { feed: (v) => ({ count: v as number }) },
  { feed: (v) => ({ counts: Object.fromEntries(COUNT_NAMES.map((n) => [n, v])) as Record<(typeof COUNT_NAMES)[number], number> }) },
  { feed: (v) => ({ profile_version: v as ProfileVersion }), mayEcho: { profile_version: VERSION_SHAPE } },
];

describe("security: no hostile value appears in any field", () => {
  const values = [...HOSTILE, ...Array.from({ length: 200 }, (_, i) => randomText(i + 1))];
  for (const paths of [false, true]) {
    it(`for every field and value (paths ${paths ? "allowed" : "refused"})`, () => {
      const l = logger<"ok", ProfileVersion>({ worker: "w", environment: "staging", outcomes: ["ok"] as const, names: ["echo"], paths, verified: isVerified });
      for (const v of values) {
        for (const { feed, mayEcho = {} } of FIELD_FEEDS) {
          lines = [];
          const fields = feed(v);
          l.event("ok", fields);
          l.error(new Error(String(v)), fields);
          for (const { text } of lines) {
            const line = JSON.parse(text) as Record<string, unknown>;
            for (const [k, out] of Object.entries(line)) {
              if (mayEcho[k]?.test(String(v)) === true) continue;
              expect(JSON.stringify(out), `${k} <- ${String(v)}`).not.toContain(String(v));
            }
          }
        }
      }
    });
  }

  it("writes a token through no id field when the claims are not verified", () => {
    log().event("ok", { claims: claimsOf({ request: TOKEN, subject: TOKEN, grant: TOKEN }) as unknown as VerifiedClaims });
    expect(lines[0]?.text).not.toContain(TOKEN);
  });
});

describe("the field types", () => {
  it("refuse an unknown key and an outcome the Worker doesn't list", () => {
    const l = log();
    // @ts-expect-error an unknown key doesn't compile
    l.event("ok", { email: "x" });
    // @ts-expect-error a free string where an outcome is due
    l.event("whatever", {});
    // @ts-expect-error a subject only comes inside verified claims
    l.event("ok", { subject: SUBJECT });
    // @ts-expect-error claims only come from verifyClaims, never a literal
    l.event("ok", { claims: { claims: { request: REQUEST, subject: SUBJECT, grant: "grant-1" } } });
    // @ts-expect-error a kid only comes from Counterpoint's loggableKid
    l.event("ok", { kid: "test-1" });
    // @ts-expect-error a Profile version only comes from Tonic's digest
    l.event("ok", { profile_version: SUBJECT });
    expect(lines).toHaveLength(6);
  });
});
