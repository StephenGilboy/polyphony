// CAD-0004 PR 3 (D-09, D-327): Cadence reports a Grant's last use to its
// TokenAuthority after the answer is fixed, at most once a minute per Grant
// per isolate, and never lets the report change the client's answer.
// Fermata's own guard (fermata test/storage) keeps D-09 across isolates.
import { LAST_USED_INTERVAL_SECS, lastUsedDue } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { describe, expect, it } from "vitest";
import { MAX_TRACKED_GRANTS, reportDue } from "../src/domain/last_used.ts";
import { type FermataBinding, fermataAuthority } from "../src/shell/auth/fermata.ts";
import { authorityFor } from "../src/shell/authority.ts";
import { GRANTS, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

const T0 = 2_000_000_000;
const SAY = () => modernCall("echo.say", { text: "x" });

/** A clock the test moves by hand. */
function clock(start = T0) {
  const c = { now: start };
  return { c, nowSeconds: () => c.now };
}

/** The testkit authority with its recordUse swapped for `recordUse`. */
function authorityWith(recordUse: (grant: string) => Promise<void>) {
  const base = testAuthority(GRANTS);
  return { authenticate: (r: Request) => base.authenticate(r), recordUse };
}

const never = () => new Promise<void>(() => {});

describe("security: a report never changes the client's answer", () => {
  for (const [name, recordUse] of Object.entries({
    throwing: async () => Promise.reject(new Error("fermata said 10.0.0.7")),
    hanging: never,
  })) {
    it(`given a ${name} report, the answer is the same as with none, and a throw logs last_used_failed without the Grant id`, async () => {
      const t = clock();
      const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" });
      const plain = await harness(env, { nowSeconds: t.nowSeconds });
      const call = SAY();
      const expected = await (await post(plain, call.body, call.headers)).json();
      const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }), { authority: authorityWith(recordUse), nowSeconds: t.nowSeconds });
      const { result, lines, records } = await logsOf(async () => {
        const r = await post(h, call.body, call.headers);
        const body = await r.json();
        await Promise.race([Promise.allSettled(h.waits), new Promise((ok) => setTimeout(ok, 50))]);
        return { status: r.status, body };
      });
      expect(result).toEqual({ status: 200, body: expected });
      expect(h.waits).toHaveLength(1);
      if (name === "throwing") expect(records.some((r) => r["outcome"] === "last_used_failed")).toBe(true);
      expect(lines.join("\n")).not.toContain("grant-reader");
      expect(lines.join("\n")).not.toContain("10.0.0.7");
    });
  }
});

describe("security: only an accepted, allowed call is recorded", () => {
  it("records nothing for a refused token", async () => {
    const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }), { nowSeconds: clock().nowSeconds });
    const call = SAY();
    expect((await post(h, call.body, { ...call.headers, authorization: "Bearer not-a-known-token" })).status).toBe(401);
    expect(h.authority.uses).toEqual([]);
    expect(h.waits).toEqual([]);
  });

  it("records nothing for a call over the Grant's limit", async () => {
    const deny = { limit: async () => ({ success: false }) };
    const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }, { GRANT_LIMIT: deny }), { nowSeconds: clock().nowSeconds });
    const call = SAY();
    expect((await post(h, call.body, call.headers)).status).toBe(429);
    expect(h.authority.uses).toEqual([]);
  });
});

describe("security: the report names only the Grant Fermata accepted", () => {
  it("given the reader's token with forged x-grant and x-subject headers, only grant-reader is reported", async () => {
    const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }), { nowSeconds: clock().nowSeconds });
    const call = SAY();
    const forged = { ...call.headers, "x-grant": "grant-all", "x-subject": "someone-else" };
    expect((await post(h, call.body, forged)).status).toBe(200);
    expect(h.authority.uses).toEqual(["grant-reader"]);
  });
});

describe("a Grant's last use", () => {
  it("is reported once for a burst and again a minute later", async () => {
    const t = clock();
    const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }), { nowSeconds: t.nowSeconds });
    const call = SAY();
    for (let i = 0; i < 3; i++) expect((await post(h, call.body, call.headers)).status).toBe(200);
    t.c.now += 59;
    await post(h, call.body, call.headers);
    expect(h.authority.uses).toEqual(["grant-reader"]);
    t.c.now += 1;
    await post(h, call.body, call.headers);
    expect(h.authority.uses).toEqual(["grant-reader", "grant-reader"]);
  });

  it("is reported for tools/list too, and per Grant", async () => {
    const h = await harness(freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }), { nowSeconds: clock().nowSeconds });
    const call = SAY();
    await post(h, call.body, call.headers);
    const body = { jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: call.body.params._meta } };
    await post(h, body, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list", authorization: `Bearer ${testToken("all")}` });
    expect(h.authority.uses).toEqual(["grant-reader", "grant-all"]);
  });
});

describe("the per-isolate map (pure)", () => {
  it("is due for a new Grant, not again inside the minute, and stays within MAX_TRACKED_GRANTS", () => {
    const map = new Map<string, number>();
    expect(reportDue(map, "g", T0)).toBe(true);
    expect(reportDue(map, "g", T0 + 59)).toBe(false);
    expect(reportDue(map, "g", T0 + 60)).toBe(true);
    for (let i = 0; i < MAX_TRACKED_GRANTS + 5; i++) reportDue(map, `grant-${i}`, T0);
    expect(map.size).toBe(MAX_TRACKED_GRANTS);
    expect(map.has("grant-0")).toBe(false);
    expect(map.has(`grant-${MAX_TRACKED_GRANTS + 4}`)).toBe(true);
  });

  it("forgets the least recently reported Grant first: a report moves its Grant to the newest end", () => {
    const map = new Map<string, number>();
    for (let i = 0; i < MAX_TRACKED_GRANTS; i++) reportDue(map, `grant-${i}`, T0);
    expect(reportDue(map, "grant-0", T0 + 60)).toBe(true);
    reportDue(map, "grant-new", T0 + 60);
    expect(map.has("grant-0")).toBe(true);
    expect(map.has("grant-1")).toBe(false);
  });
});

describe("D-09's interval", () => {
  it("is Counterpoint's exported constant, the same one lastUsedDue uses", () => {
    expect(LAST_USED_INTERVAL_SECS).toBe(60);
    const at = (d: number) => lastUsedDue(T0 - d, T0);
    expect(at(LAST_USED_INTERVAL_SECS)).toMatchObject({ ok: true, value: true });
    expect(at(LAST_USED_INTERVAL_SECS - 1)).toMatchObject({ ok: true, value: false });
  });
});

describe("Fermata's recordUse over the binding", () => {
  const owner = "0".repeat(64);
  const binding = (recordLastUsed: unknown) => ({ validateToken: async () => null, recordLastUsed });

  it("resolves when Fermata answers true or false (false: no row changed)", async () => {
    for (const answer of [true, false]) {
      const seen: unknown[] = [];
      const a = fermataAuthority(binding(async (g: unknown) => (seen.push(g), answer)), owner);
      await expect(a.recordUse("grant-1")).resolves.toBeUndefined();
      expect(seen).toEqual(["grant-1"]);
    }
  });

  it("rejects on a throw, a hang past the timeout, or a binding without recordLastUsed", async () => {
    await expect(fermataAuthority(binding(async () => Promise.reject(new Error("x"))), owner).recordUse("g")).rejects.toBeDefined();
    await expect(fermataAuthority(binding(never), owner, 20).recordUse("g")).rejects.toBeDefined();
    await expect(fermataAuthority(binding(undefined), owner).recordUse("g")).rejects.toBeDefined();
  });
});

/** The pool's stand-in Fermata as the FERMATA binding: a real workerd RPC stub, not a plain object. */
type StandInFermata = FermataBinding & { lastUsedReports(): Promise<string[]> };

describe("FU-759: a report crosses the real FERMATA binding", () => {
  const owner = "0".repeat(64);

  it("resolves through a real RPC stub and reaches Fermata's recordLastUsed with the Grant id", async () => {
    const fermata = freshEnv()["FERMATA"] as StandInFermata;
    const before = (await fermata.lastUsedReports()).length;
    await expect(fermataAuthority(fermata, owner).recordUse("grant-over-rpc")).resolves.toBeUndefined();
    expect((await fermata.lastUsedReports()).slice(before)).toEqual(["grant-over-rpc"]);
  });

  it("given Cadence with Fermata's authority, an accepted call's Grant reaches Fermata and nothing logs last_used_failed", async () => {
    const env = freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" });
    const fermata = env["FERMATA"] as StandInFermata;
    const before = (await fermata.lastUsedReports()).length;
    const h = await harness(env, { authority: authorityFor(env), nowSeconds: clock().nowSeconds });
    const call = SAY();
    const { result, records } = await logsOf(async () => {
      const r = await post(h, call.body, { ...call.headers, authorization: "Bearer fermata-reader" });
      await r.text();
      await Promise.allSettled(h.waits);
      return r.status;
    });
    expect(result).toBe(200);
    expect(h.waits).toHaveLength(1);
    expect(records.some((r) => r["outcome"] === "last_used_failed")).toBe(false);
    expect((await fermata.lastUsedReports()).slice(before)).toEqual(["grant-reader"]);
  });
});
