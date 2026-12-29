// CAD-0013 (D-404), in process: what a timed-out write tells the client,
// that a write's call is held from its start and for how long, the late
// line, and that the breaker counts as before. That the hold really keeps a
// Motif working after the answer is test/node/held_write.test.ts's.
import { BoundMotifs, CONTRACT_VERSION, type signClaims } from "@polyphony/counterpoint";
import { antiphonManifest } from "../../motif-antiphon/src/domain/manifest.ts";
import { afterEach, describe, expect, it } from "vitest";
import { keysFor } from "../src/shell/keys.ts";
import { type HoldWith, sendCall } from "../src/shell/call_motif.ts";
import type { LateEnd } from "../src/shell/held_write.ts";
import { configFor, createCadence } from "../src/shell/mcp.ts";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { testAuthority } from "@polyphony/testkit/authority";
import { GRANTS, type Harness, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { advance, answered, disable, envWith, probe, registryWith, resetClock, tool } from "./registry/states.ts";

afterEach(resetClock);

const WAIT_MS = 60;
const MAYBE = { content: [{ type: "text", text: "This took too long to answer, so the change may or may not have gone through. Wait a minute, check whether it did, and only then try again." }], isError: true };
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };
const TEMPORARILY = { content: [{ type: "text", text: "This tool is temporarily unavailable." }], isError: true };
const SECRET = "robin@example.test at 10.0.0.7";
const OK = JSON.stringify({ kind: "ok", content: [{ type: "text", text: SECRET }] });

/** Echo, with a write, a read, and an unmarked Tool on a read Scope. */
const MANIFEST = JSON.stringify({
  motif: "echo",
  contract: CONTRACT_VERSION,
  tools: [{ ...tool("echo.change", "echo:read"), annotations: { destructiveHint: true } }, { ...tool("echo.look", "echo:read"), annotations: { readOnlyHint: true } }, tool("echo.say", "echo:read")],
});

/** A Motif whose call the test ends by hand. */
function byHand() {
  const calls: { answer(text: string): void; fail(): void }[] = [];
  const binding = {
    manifest: async () => MANIFEST,
    call: () => new Promise<string>((resolve, reject) => calls.push({ answer: resolve, fail: () => reject(new Error(SECRET)) })),
  };
  return { calls, binding };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function world(options: { writeHoldMs?: number; motifTimeoutMs?: number } = {}) {
  const motif = byHand();
  const env = envWith({ MOTIF_ECHO: motif.binding });
  const reg = await registryWith(env, probe({ MOTIF_ECHO: answered(MANIFEST) }));
  env.REGISTRY = reg.ns;
  const h = await harness(env, { motifTimeoutMs: WAIT_MS, ...options });
  return { motif, env, h };
}

async function call(h: Harness, name: string): Promise<unknown> {
  const c = modernCall(name, {});
  const r = await post(h, c.body, c.headers);
  const { result, error } = (await r.json()) as { result?: { content: unknown; isError?: unknown }; error?: unknown };
  return result === undefined ? error : { content: result.content, isError: result.isError };
}

/** The held call: Cadence hands it over first, before last-used. */
const heldBy = (h: Harness) => h.waits[0] as Promise<unknown>;

async function settledWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([p.then(() => true), sleep(ms).then(() => false)]);
}

const late = (records: Record<string, unknown>[]) => records.filter((r) => String(r.outcome).startsWith("motif_late"));

describe("what a timed-out call tells the client", () => {
  it("says a write may have gone through, and to wait and check first (acceptance 3)", async () => {
    const { h } = await world();
    expect(await call(h, "echo.change")).toEqual(MAYBE);
  });

  it.each(["echo.look", "echo.say"])("still says only that the tool failed for a read, %s (acceptance 4)", async (name) => {
    const { h } = await world();
    expect(await call(h, name)).toEqual(FAILED);
  });

  it("says the same of a write when there is no execution context to hold it with", async () => {
    const { env } = await world();
    const cadence = createCadence({ authority: testAuthority(GRANTS), motifTimeoutMs: WAIT_MS });
    const c = modernCall("echo.change", {});
    // The local level has no Access gate, so no cert is fetched.
    const local = { ...env, POLYPHONY_ENVIRONMENT: "local", CADENCE_ACCESS_TEAM: undefined, CADENCE_ACCESS_AUD: undefined };
    const r = await cadence.fetch(new Request("https://polyphony.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer polyphony-testkit-synthetic-claims.reader", ...c.headers }, body: JSON.stringify(c.body) }), local);
    expect(((await r.json()) as { result: unknown }).result).toMatchObject(MAYBE);
  });

  it("keeps the generic text for a write that throws in time, and writes no late line", async () => {
    const { h, motif } = await world();
    const { result, records } = await logsOf(async () => {
      const answer = call(h, "echo.change");
      while (motif.calls.length === 0) await sleep(1);
      motif.calls[0]?.fail();
      const r = await answer;
      await heldBy(h);
      return r;
    });
    expect(result).toEqual(FAILED);
    expect(late(records)).toEqual([]);
  });
});

describe("holding a write's call (acceptance 1, 2, 4)", () => {
  it("hands it to waitUntil as it starts, before it settles or times out, and calls the Motif once", async () => {
    const { h, motif } = await world({ motifTimeoutMs: 5_000 });
    const answer = call(h, "echo.change");
    while (motif.calls.length === 0) await sleep(1);
    expect(h.waits).toHaveLength(1);
    expect(await settledWithin(heldBy(h), 30)).toBe(false);
    motif.calls[0]?.answer(OK);
    expect(await answer).toMatchObject({ content: [{ text: SECRET }] });
    expect(await settledWithin(heldBy(h), 1_000)).toBe(true);
    expect(motif.calls).toHaveLength(1);
  });

  it("goes on holding a timed-out write until it ends", async () => {
    const { h, motif } = await world();
    expect(await call(h, "echo.change")).toEqual(MAYBE);
    expect(await settledWithin(heldBy(h), 100)).toBe(false);
    motif.calls[0]?.answer(OK);
    expect(await settledWithin(heldBy(h), 1_000)).toBe(true);
    expect(motif.calls).toHaveLength(1);
  });

  it("holds nothing for a read, an unknown Tool, a refused Scope or the list: last-used is all waitUntil gets", async () => {
    for (const run of [
      (h: Harness) => call(h, "echo.look"),
      (h: Harness) => call(h, "echo.gone"),
      (h: Harness) => post(h, { jsonrpc: "2.0", id: 1, method: "tools/list" }),
    ]) {
      const { h } = await world();
      await run(h);
      expect(h.waits).toHaveLength(1);
      expect(await settledWithin(heldBy(h), 1_000)).toBe(true);
      expect(h.authority.uses).toHaveLength(1);
    }
    const { h, motif } = await world();
    const c = modernCall("echo.change", {});
    expect((await post(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.other" })).status).toBe(403);
    expect(h.waits).toHaveLength(1);
    expect(motif.calls).toHaveLength(0);
  });

  it("holds nothing for a Motif that can't take calls, whose answer is unchanged", async () => {
    const motif = byHand();
    const env = envWith({ MOTIF_ECHO: motif.binding });
    env.REGISTRY = (await registryWith(env, probe({ MOTIF_ECHO: answered(MANIFEST) }), disable("echo"))).ns;
    const h = await harness(env, { motifTimeoutMs: WAIT_MS });
    expect(await call(h, "echo.change")).toEqual(TEMPORARILY);
    expect(h.waits).toHaveLength(1);
    expect(motif.calls).toHaveLength(0);
  });

  it("changes nothing for the public chat, whose Tools never write", async () => {
    const { env } = await world();
    const { result, records } = await logsOf(() => createPublicChat({ motifTimeoutMs: WAIT_MS }).callTool(env, "echo.say", "{}", crypto.randomUUID()));
    expect(JSON.parse(result)).toEqual(FAILED);
    expect(late(records)).toEqual([]);
  });
});

describe("the limit on holding a write", () => {
  /** A write sent straight through sendCall with claims that expire `ms` from now and no test override of the hold. */
  async function sent(claimsMs: number, timeoutMs: number, answerAfter: number | null) {
    const motif = byHand();
    const env = freshEnv({}, { MOTIF_ECHO: motif.binding });
    const config = configFor(env);
    if (!config.ok) throw new Error("config");
    const keys = await keysFor(env, config.value);
    if (!keys.ok) throw new Error("keys");
    const bound = new BoundMotifs();
    bound.acceptManifest("MOTIF_ECHO", MANIFEST);
    const now = Math.floor(Date.now() / 1000);
    const allowed = bound.claimsForCall({ issuer: config.value.issuer, subject: `${"A".repeat(42)}E`, grant: "g", token_scopes: "echo:read", request: "r" }, "echo.change", now);
    if (!allowed.ok) throw new Error(allowed.error.type);
    const waits: Promise<unknown>[] = [];
    const ends: LateEnd[] = [];
    const execution: HoldWith["execution"] = { waitUntil: (p) => void waits.push(p) };
    // Whole seconds, as claims are, so the clock is put where they expire claimsMs from now.
    const expiresAt = allowed.value.expiresAt;
    const real = Date.now();
    advance(expiresAt * 1000 - claimsMs - real);
    const answer = sendCall(env, "MOTIF_ECHO", allowed.value, {}, keys.signer as Parameters<typeof signClaims>[1], timeoutMs, null, null, null, { execution, late: (e) => void ends.push(e) });
    // Signing comes first, so wait for the call to have started.
    while (motif.calls.length === 0) await sleep(1);
    if (answerAfter !== null) setTimeout(() => motif.calls[0]?.answer(OK), answerAfter);
    return { answer, held: () => waits[0] as Promise<unknown>, ends };
  }

  it("is the expiry of the claims that allowed it, with nothing overridden", async () => {
    const s = await sent(400, 50, null);
    expect(await s.answer).toEqual({ got: "failure", failure: "Timeout" });
    expect(await settledWithin(s.held(), 150)).toBe(false);
    expect(await settledWithin(s.held(), 1_000)).toBe(true);
    expect(s.ends).toEqual([{ ended: "cut" }]);
  });

  it("is about 30 seconds for a real call: its claims' whole life", async () => {
    const { h } = await world();
    const delays: unknown[] = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = ((f: () => void, ms?: number) => (delays.push(ms), original(f, ms))) as typeof setTimeout;
    try {
      expect(await call(h, "echo.change")).toEqual(MAYBE);
    } finally {
      globalThis.setTimeout = original;
    }
    const holds = delays.filter((d): d is number => typeof d === "number" && d > 20_000);
    expect(holds).toHaveLength(1);
    expect(holds[0]).toBeGreaterThan(27_000);
    expect(holds[0]).toBeLessThanOrEqual(30_000);
  });

  it("passing while Cadence still waits calls nothing cut: a write answered in time has no late line", async () => {
    const s = await sent(50, 2_000, 200);
    expect(await s.answer).toEqual({ got: "answer", text: OK });
    await s.held();
    expect(s.ends).toEqual([]);
  });

  it("passing before Cadence's wait ends in a timeout is one cut, told only once both have passed", async () => {
    const s = await sent(50, 300, null);
    expect(await settledWithin(s.held(), 150)).toBe(false);
    expect(s.ends).toEqual([]);
    expect(await s.answer).toEqual({ got: "failure", failure: "Timeout" });
    await s.held();
    expect(s.ends).toEqual([{ ended: "cut" }]);
  });
});

describe("the late line (acceptance 6; security 2)", () => {
  const ENDS: [string, (c: { answer(t: string): void; fail(): void }) => void, string, string][] = [
    ["answers", (c) => c.answer(OK), "motif_late", "tools-call:ok"],
    ["answers a Tool error", (c) => c.answer(JSON.stringify({ kind: "err", code: "internal", message: SECRET })), "motif_late", "tools-call:tool_error"],
    ["answers nonsense", (c) => c.answer(SECRET), "motif_late", "tools-call:bad_answer"],
    ["throws", (c) => c.fail(), "motif_late_failed", "tools-call:threw"],
  ];

  it.each(ENDS)("a write that %s late has one line, with the request's id, Motif and Tool and nothing it said", async (_what, end, outcome, reason) => {
    const { h, motif } = await world();
    const { result, records, lines, errors } = await logsOf(async () => {
      const r = await call(h, "echo.change");
      end(motif.calls[0] as (typeof motif.calls)[number]);
      await heldBy(h);
      return r;
    });
    expect(result).toEqual(MAYBE);
    const request = records.find((r) => r.outcome === "motif_timeout");
    const written = late(records);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ outcome, reason, request_id: request?.request_id, motif: "echo", tool: "echo.change" });
    expect(Number(written[0]?.duration_ms)).toBeGreaterThanOrEqual(WAIT_MS - 5);
    expect(errors.some((l) => l.includes("motif_late"))).toBe(outcome === "motif_late_failed");
    for (const part of ["robin", "10.0.0.7"]) expect(lines.join("\n")).not.toContain(part);
  });

  it("a write still going at the limit has one line saying it was cut, whatever it does after", async () => {
    const { h, motif } = await world({ writeHoldMs: 150 });
    const { records } = await logsOf(async () => {
      await call(h, "echo.change");
      await heldBy(h);
      motif.calls[0]?.answer(OK);
      await sleep(20);
    });
    expect(late(records)).toHaveLength(1);
    expect(late(records)[0]).toMatchObject({ outcome: "motif_late_failed", reason: "tools-call:cut", tool: "echo.change" });
  });

  it("there is none for a write answered in time, or for a read that timed out", async () => {
    const { h, motif } = await world();
    const { records } = await logsOf(async () => {
      const answer = call(h, "echo.change");
      while (motif.calls.length === 0) await sleep(1);
      motif.calls[0]?.answer(OK);
      await answer;
      await heldBy(h);
      await call(h, "echo.look");
      motif.calls[1]?.answer(OK);
      await sleep(20);
    });
    expect(late(records)).toEqual([]);
  });
});

describe("the isolate breaker (acceptance 7)", () => {
  const OPEN_AFTER = TEST_HEALTH_POLICY.isolate_open_after;

  it("counts each timed-out write once; its late failure adds nothing", async () => {
    const { h, motif } = await world();
    for (let i = 0; i < OPEN_AFTER - 1; i++) {
      expect(await call(h, "echo.change")).toEqual(MAYBE);
      motif.calls[i]?.fail();
    }
    await Promise.all(h.waits);
    // Still closed: one more reaches the Motif, and only then does it open.
    expect(await call(h, "echo.change")).toEqual(MAYBE);
    expect(motif.calls).toHaveLength(OPEN_AFTER);
    expect(await call(h, "echo.change")).toEqual(TEMPORARILY);
    expect(motif.calls).toHaveLength(OPEN_AFTER);
  });

  it("isn't closed by a write that finishes late", async () => {
    const { h, motif } = await world();
    for (let i = 0; i < OPEN_AFTER; i++) expect(await call(h, "echo.change")).toEqual(MAYBE);
    for (const c of motif.calls) c.answer(OK);
    await Promise.all(h.waits);
    expect(await call(h, "echo.change")).toEqual(TEMPORARILY);
  });
});

describe("security: Lockdown or a revoked Grant while a timed-out write is still held", () => {
  it.each([
    ["Lockdown", { ok: false, status: 503, reason: "locked" }],
    ["a revoke", { ok: false, status: 401 }],
  ] as const)("%s refuses every new call at once, and the held write ends at its limit", async (_what, refusal) => {
    const HOLD_MS = 600;
    const motif = byHand();
    const env = envWith({ MOTIF_ECHO: motif.binding });
    env.REGISTRY = (await registryWith(env, probe({ MOTIF_ECHO: answered(MANIFEST) }))).ns;
    const good = testAuthority(GRANTS);
    let refused = false;
    const authority = { recordUse: good.recordUse, authenticate: async (r: Request) => (refused ? refusal : good.authenticate(r)) };
    const h = await harness(env, { authority, motifTimeoutMs: WAIT_MS, writeHoldMs: HOLD_MS });
    const { records } = await logsOf(async () => {
      const started = Date.now();
      expect(await call(h, "echo.change")).toEqual(MAYBE);
      refused = true;
      for (const name of ["echo.change", "echo.look"]) {
        const c = modernCall(name, {});
        expect((await post(h, c.body, c.headers)).status).toBe(refusal.status);
      }
      // The write was still held while those were refused.
      expect(await settledWithin(heldBy(h), 0)).toBe(false);
      expect(await settledWithin(heldBy(h), HOLD_MS * 3)).toBe(true);
      expect(Date.now() - started).toBeGreaterThanOrEqual(HOLD_MS - 5);
    });
    expect(motif.calls).toHaveLength(1);
    expect(late(records).map((r) => r.reason)).toEqual(["tools-call:cut"]);
  });
});

describe("security: the caller learns nothing new", () => {
  it("a Tool the token can't call answers the same whether it writes or not", async () => {
    const { h } = await world();
    const answers = await Promise.all(["echo.change", "echo.look"].map(async (name) => {
      const c = modernCall(name, {});
      const r = await post(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.other" });
      return { status: r.status, challenge: r.headers.get("www-authenticate"), body: await r.text() };
    }));
    expect(answers[0]).toEqual(answers[1]);
  });
});

describe("every live Tool's class (D-404), so a new Tool's is seen in review", () => {
  it("is what its hints and Scope make it", async () => {
    const env = freshEnv();
    const bound = new BoundMotifs();
    const writes: string[] = [];
    const reads: string[] = [];
    // Antiphon isn't bound before ANT-0008, so its manifest comes from its source.
    const manifests = new Map([["MOTIF_ANTIPHON", JSON.stringify(antiphonManifest(CONTRACT_VERSION))]]);
    for (const b of ["MOTIF_ECHO", "MOTIF_FUGUE", "MOTIF_REPERTOIRE", "MOTIF_TONIC"]) manifests.set(b, await (env[b] as { manifest(): Promise<string> }).manifest());
    for (const [b, text] of manifests) {
      expect(bound.acceptManifest(b, text).ok).toBe(true);
      for (const t of (JSON.parse(text) as { tools: { name: string }[] }).tools) {
        const w = bound.route(t.name);
        if (!w.ok) throw new Error(w.error.type);
        (w.value.may_write ? writes : reads).push(t.name);
      }
    }
    expect({ writes: writes.sort(), reads: reads.sort() }).toEqual({
      writes: [
        "antiphon.send", "antiphon.sender_set", "antiphon.state_set", "antiphon.triage_set", "antiphon.vocabulary_set",
        "fugue.discard_draft", "fugue.discard_page_draft", "fugue.draft_link", "fugue.draft_page", "fugue.draft_post", "fugue.publish_page", "fugue.publish_post", "fugue.react", "fugue.respond", "fugue.restore_version", "fugue.unpublish_page", "fugue.unpublish_post", "fugue.vote", "fugue.withdraw", "fugue.withdraw_version",
        "repertoire.approve", "repertoire.audience_set", "repertoire.decline", "repertoire.import", "repertoire.propose", "repertoire.withdraw",
        "tonic.draft_profile", "tonic.publish_profile", "tonic.rollback_profile", "tonic.withdraw_version",
      ],
      reads: [
        "antiphon.inbox", "antiphon.intake", "antiphon.message", "antiphon.my_messages", "antiphon.senders", "antiphon.vocabulary",
        "echo.hello", "echo.say",
        "fugue.drafts", "fugue.latest", "fugue.my_responses", "fugue.page", "fugue.pages", "fugue.post_versions", "fugue.posts", "fugue.read", "fugue.search", "fugue.shared_draft", "fugue.show_draft", "fugue.show_page_draft",
        "repertoire.my_proposals", "repertoire.proposal", "repertoire.proposals", "repertoire.read", "repertoire.search", "repertoire.themes",
        "tonic.contact", "tonic.profile", "tonic.profile_versions", "tonic.projects", "tonic.review_findings", "tonic.search", "tonic.show_draft", "tonic.skills", "tonic.work_history",
      ],
    });
  });
});
