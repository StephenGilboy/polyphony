// CAD-0003 PR 2 (D-291): the Fermata-backed TokenAuthority. The answer's
// reader is pure; the authority is driven here with in-process bindings
// (throwing at once, rejecting, hanging past a short limit, ill-shaped,
// refusing, granting), and once through Cadence with the pool's stand-in
// Fermata and the real Echo.
import { describe, expect, it } from "vitest";
import { readAnswer } from "../../src/domain/auth/answer.ts";
import { fermataAuthority } from "../../src/shell/auth/fermata.ts";
import { authorityFor } from "../../src/shell/authority.ts";
import { freshEnv, harness, logsOf, modernCall, post } from "../helpers.ts";

const SUBJECT = "A".repeat(43);
const OWNER = `${"B".repeat(42)}E`;
const GRANTED = { ok: true, subjectId: SUBJECT, grantId: "grant-1", scopes: "echo:read", expiresAt: 4_102_444_800 };
const request = (token = "tok") => new Request("https://polyphony.test/mcp", { method: "POST", headers: { authorization: `Bearer ${token}` } });

describe("readAnswer: nothing Fermata sends is trusted before it has the answer's shape", () => {
  it("reads a granted answer and Fermata's one refusal", () => {
    expect(readAnswer(GRANTED)).toEqual({ kind: "granted", subjectId: SUBJECT, grantId: "grant-1", scopes: "echo:read", expiresAt: 4_102_444_800 });
    expect(readAnswer({ ok: false })).toEqual({ kind: "refused" });
  });

  it("reads exactly Fermata's Lockdown answer as locked (FER-0009, D-360)", () => {
    expect(readAnswer({ ok: false, locked: true })).toEqual({ kind: "locked" });
  });

  it("reads exactly Fermata's answer for a token it couldn't check as unavailable (FU-880)", () => {
    expect(readAnswer({ ok: false, unavailable: true })).toEqual({ kind: "unavailable" });
    for (const v of [{ ok: false, unavailable: false }, { ok: false, unavailable: "true" }, { ok: false, unavailable: true, why: "x" }, { ok: false, unavailable: true, locked: true }, { ok: true, unavailable: true }, { ...GRANTED, unavailable: true }]) {
      expect(readAnswer(v), JSON.stringify(v)).toEqual({ kind: "ill-shaped" });
    }
  });

  it("calls a Lockdown answer with a different value or another key ill-shaped", () => {
    for (const v of [{ ok: false, locked: false }, { ok: false, locked: "true" }, { ok: false, locked: 1 }, { ok: false, locked: true, why: "x" }, { ok: true, locked: true }, { ...GRANTED, locked: true }]) {
      expect(readAnswer(v), JSON.stringify(v)).toEqual({ kind: "ill-shaped" });
    }
  });

  it("calls anything else ill-shaped: a refusal with more keys, a missing or bad field, an empty Scope string, a fractional or negative expiry", () => {
    const bad: unknown[] = [
      null,
      "ok",
      [],
      {},
      { ok: "true" },
      { ok: false, reason: "x" },
      { ...GRANTED, subjectId: "A".repeat(42) },
      { ...GRANTED, subjectId: `${"A".repeat(42)}=` },
      // 43 base64url characters, but not a SubjectId: its last character carries bits a 32-byte digest never has (review r1 note 2).
      { ...GRANTED, subjectId: `${"A".repeat(42)}B` },
      { ...GRANTED, grantId: "" },
      { ...GRANTED, grantId: "g".repeat(65) },
      { ...GRANTED, grantId: "a b" },
      { ...GRANTED, scopes: "" },
      { ...GRANTED, scopes: "echo:read  vault:read" },
      { ...GRANTED, scopes: "echo:read\nvault:read" },
      { ...GRANTED, scopes: "x".repeat(1025) },
      { ...GRANTED, expiresAt: 1.5 },
      { ...GRANTED, expiresAt: -1 },
      { ...GRANTED, expiresAt: "4102444800" },
    ];
    for (const v of bad) expect(readAnswer(v), JSON.stringify(v)).toEqual({ kind: "ill-shaped" });
  });
});

describe("security: given Fermata's answers, the authority (D-291)", () => {
  const with_ = (validateToken: (t: string) => Promise<unknown>, timeoutMs = 50) => fermataAuthority({ validateToken }, OWNER, timeoutMs);

  it("passes a granted answer on as the call context, and hands Fermata the bearer token alone", async () => {
    const seen: string[] = [];
    const r = await with_(async (t) => (seen.push(t), GRANTED)).authenticate(request("the-token"));
    expect(r).toEqual({ ok: true, subject: SUBJECT, grant: "grant-1", scopes: "echo:read" });
    expect(seen).toEqual(["the-token"]);
  });

  it("answers 401 to Fermata's refusal, and to a visitor's Grant holding a Private Scope (logged as held_scope)", async () => {
    expect(await with_(async () => ({ ok: false })).authenticate(request())).toEqual({ ok: false, status: 401 });
    expect(await with_(async () => ({ ...GRANTED, scopes: "echo:read arpeggio:read_private" })).authenticate(request())).toEqual({ ok: false, status: 401, reason: "held_scope" });
  });

  it("lets the Owner's Grant hold a Private Scope", async () => {
    expect((await with_(async () => ({ ...GRANTED, subjectId: OWNER, scopes: "arpeggio:read_private" })).authenticate(request())).ok).toBe(true);
  });

  it("answers 503, never 401 and never a pass, when Fermata throws at once, rejects, hangs past the limit or answers ill-shaped", async () => {
    const throwsAtOnce = (() => {
      throw new Error("down");
    }) as unknown as (t: string) => Promise<unknown>;
    for (const f of [throwsAtOnce, async () => Promise.reject(new Error("down")), () => new Promise<unknown>(() => {}), async () => ({ ok: true })]) {
      expect(await with_(f).authenticate(request())).toEqual({ ok: false, status: 503 });
    }
  });

  it("answers 503 with the reason locked to Fermata's Lockdown answer, never 401 and never a pass", async () => {
    expect(await with_(async () => ({ ok: false, locked: true })).authenticate(request())).toEqual({ ok: false, status: 503, reason: "locked" });
  });

  it("answers 503, never 401 and never a pass, when Fermata couldn't check the token (FU-880)", async () => {
    expect(await with_(async () => ({ ok: false, unavailable: true })).authenticate(request())).toEqual({ ok: false, status: 503 });
  });

  it("never asks Fermata about an absent or malformed token", async () => {
    let asked = 0;
    const a = with_(async () => (asked++, GRANTED));
    expect(await a.authenticate(new Request("https://polyphony.test/mcp"))).toEqual({ ok: false, status: 401 });
    expect(await a.authenticate(new Request("https://polyphony.test/mcp", { headers: { authorization: "Basic x" } }))).toEqual({ ok: false, status: 401 });
    expect(asked).toBe(0);
  });
});

describe("given Cadence with Fermata's authority and a token Fermata grants", () => {
  it("then tools/list shows the Tools its Scopes allow", async () => {
    const env = freshEnv();
    const cadence = await harness(env, { authority: authorityFor(env) });
    const r = await post(cadence, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: "Bearer fermata-reader" });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("echo.hello");
  });
});

/** A REGISTRY stand-in that counts every reach for the registry object, then passes it on. */
function countingRegistry(env: Record<string, unknown>) {
  const real = env["REGISTRY"] as { getByName(name: string): unknown };
  const seen = { reads: 0 };
  return { seen, binding: { getByName: (name: string) => (seen.reads++, real.getByName(name)) } };
}

describe("security: given Lockdown is on, a token Fermata answers locked for (FER-0009)", () => {
  async function lockedCall(token: string) {
    const keys: string[] = [];
    const base = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: true }) } });
    const registry = countingRegistry(base);
    const env: Record<string, unknown> = { ...base, REGISTRY: registry.binding };
    const cadence = await harness(env, { authority: authorityFor(env) });
    const call = modernCall("echo.say", { text: "x" });
    const { result, records } = await logsOf(async () => {
      const r = await post(cadence, call.body, { ...call.headers, authorization: `Bearer ${token}` });
      return { status: r.status, text: await r.text(), headers: [...r.headers].filter(([k]) => k !== "date") };
    });
    const motifCalls = await (env["MOTIF_ECHO"] as { callCount(): Promise<number> }).callCount();
    return { result, records, keys, reads: registry.seen.reads, motifCalls };
  }

  it("gets 503, and no per-Grant limit, registry read or Motif is reached", async () => {
    const locked = await lockedCall("fermata-locked");
    expect(locked.result.status).toBe(503);
    expect(locked.keys).toEqual([]);
    expect(locked.reads).toBe(0);
    expect(locked.motifCalls).toBe(0);
  });

  it("gets the same answer as when Fermata can't be asked, so the holder learns nothing more", async () => {
    const locked = await lockedCall("fermata-locked");
    const down = await lockedCall("fermata-throws");
    expect(locked.result).toEqual(down.result);
  });

  it("is logged as lockdown, naming no Grant and no token", async () => {
    const locked = await lockedCall("fermata-locked");
    expect(locked.records.at(-1)).toMatchObject({ outcome: "lockdown", status: 503, reason: "tools-call:lockdown" });
    expect(JSON.stringify(locked.records)).not.toContain("fermata-locked");
  });
});

describe("security: given Fermata couldn't check a token (FU-880, D-291)", () => {
  async function called(token: string) {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" });
    const cadence = await harness(env, { authority: authorityFor(env) });
    const call = modernCall("echo.say", { text: "x" });
    const { result, records } = await logsOf(async () => {
      const r = await post(cadence, call.body, { ...call.headers, authorization: `Bearer ${token}` });
      return { status: r.status, text: await r.text(), headers: [...r.headers].filter(([k]) => k !== "date") };
    });
    return { result, records, motifCalls: await (env["MOTIF_ECHO"] as { callCount(): Promise<number> }).callCount() };
  }

  it("then the client gets 503 with no challenge, so it keeps its token, and no Motif is reached", async () => {
    const { result, records, motifCalls } = await called("fermata-unavailable");
    expect(result.status).toBe(503);
    expect(result.headers.map(([k]) => k)).not.toContain("www-authenticate");
    expect(motifCalls).toBe(0);
    expect(records.at(-1)).toMatchObject({ status: 503, reason: "tools-call:fermata_unavailable" });
  });

  it("then the answer is the one for a Fermata that can't be asked at all, while a refused token still gets its 401", async () => {
    expect((await called("fermata-unavailable")).result).toEqual((await called("fermata-throws")).result);
    expect((await called("fermata-refused")).result.status).toBe(401);
  });
});
