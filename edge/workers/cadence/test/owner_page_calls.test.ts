// CAD-0014 PR 3: OwnerPageCalls.call, how the Owner's own pages reach a
// Motif (D-429). Fermata and Repertoire are stand-ins that record what they
// are asked; the registry and Counterpoint are real. Security scenarios
// first (D-35). Every value is synthetic.
import { createVerifyingKeys, ownerPageCall, verifyClaims } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { TEST_ISSUER, TEST_KEY, TEST_SUBJECT, bytesOfHex } from "@polyphony/testkit/claims";
import { createExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_OWNER_PAGE_ANSWER_BYTES, MAX_OWNER_PAGE_ARGS_BYTES } from "../src/domain/limits.ts";
import { OwnerPageCalls } from "../src/index.ts";
import { createOwnerPageCalls } from "../src/shell/owner_page_calls.ts";
import { harness, logsOf, modernCall, post } from "./helpers.ts";
import { RID, SECRET, after, err, motif, ok } from "./page_read_world.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { MAX_AGE_MS, type Step, advance, answered, disable, envWith, manifestOf, probe, registryWith, resetClock, tool } from "./registry/states.ts";

afterEach(resetClock);

const OWNER = (workerEnv as unknown as { CADENCE_OWNER_SUBJECT_ID: string }).CADENCE_OWNER_SUBJECT_ID;
const COOKIE = `__Host-fermata-owner=${"s3cret-cookie_".repeat(3)}A`;
const LIST = [
  ["lessons_pile", "repertoire.review_pile", false],
  ["lessons_open", "repertoire.review_open", false],
  ["lessons_choose", "repertoire.review_choose", true],
  ["lessons_choices", "repertoire.review_choices", false],
  ["lessons_result", "repertoire.review_result", false],
  ["lessons_continue", "repertoire.review_continue", true],
] as const;
const NOT_HERE = ["lessons_fix", "lessons_carry_out"];

/** Repertoire with the review Tools. Two hints say the opposite of the closed list. */
const REVIEW = {
  ...(JSON.parse(manifestOf("repertoire", [])) as object),
  tools: [
    tool("repertoire.read", "repertoire:read"),
    ...LIST.map(([, name]) => ({
      ...tool(name, "repertoire:review"),
      ...(name === "repertoire.review_choose" ? { annotations: { readOnlyHint: true } } : {}),
      ...(name === "repertoire.review_pile" ? { annotations: { destructiveHint: true } } : {}),
    })),
    tool("repertoire.review_fix", "repertoire:review"),
    tool("repertoire.review_carry_out", "repertoire:confirmed"),
  ],
};
const online = (manifest: unknown): Step[] => [1, 2, 3].map(() => probe({ MOTIF_REPERTOIRE: answered(JSON.stringify(manifest)) }));
const ON = online(REVIEW);
const DOWN = probe({ MOTIF_REPERTOIRE: "TransportFailed" });

const session = (subjectId: string = OWNER) => ({ ok: true, subjectId, scopes: "repertoire:read", endsAt: Math.floor(Date.now() / 1000) + 600 });

async function world(overrides: Record<string, unknown> = {}, ...steps: Step[]) {
  const { s: repertoire, binding } = motif();
  repertoire.answer = () => ok({ said: SECRET });
  const asked: unknown[][] = [];
  const fermata: { answer: () => unknown } = { answer: () => session() };
  const pages = { session: async (...a: unknown[]) => (asked.push(a), fermata.answer()) };
  const counted: string[] = [];
  const GRANT_LIMIT = { limit: async ({ key }: { key: string }) => (counted.push(key), { success: true }) };
  const env = envWith({ MOTIF_REPERTOIRE: binding }, { MOTIF_FUGUE: undefined, FERMATA_OWNER_PAGES: pages, GRANT_LIMIT, ...overrides });
  const reg = await registryWith(env, ...(steps.length > 0 ? steps : ON));
  if (!Object.hasOwn(overrides, "REGISTRY")) env["REGISTRY"] = reg.ns;
  const waits: Promise<unknown>[] = [];
  return { env, reg, repertoire, fermata, asked, counted, waits, ctx: { waitUntil: (p: Promise<unknown>) => void waits.push(p) } };
}
type World = Awaited<ReturnType<typeof world>>;

type Ask = { cookie?: unknown; name?: unknown; args?: unknown; deadlineMs?: unknown; ceilingMs?: number };
async function callText(w: Pick<World, "env" | "ctx">, ask: Ask = {}): Promise<string> {
  const { cookie = COOKIE, name = "lessons_pile", args = "{}", deadlineMs = 2_000 } = ask;
  const core = createOwnerPageCalls(ask.ceilingMs === undefined ? {} : { ceilingMs: ask.ceilingMs });
  return new TextDecoder().decode(await core.call(w.env, w.ctx, cookie, { name, argsJson: args, deadlineMs, requestId: RID }));
}
const call = async (...a: Parameters<typeof callText>) => JSON.parse(await callText(...a)) as { answer: string; content?: { text: string }[] };
const mine = (records: Record<string, unknown>[]) => records.filter((r) => String(r.reason).startsWith("owner-page"));

describe("security: what the Motif is asked, and as whom", () => {
  it.each(LIST)("given a live Owner session, when a page asks for %s, then %s alone is called, as the Owner, with one Scope", async (name, toolName) => {
    const w = await world();
    expect(await call(w, { name, args: '{"id":"P-1"}' })).toEqual({ answer: "ok", content: [{ type: "text", text: JSON.stringify({ said: SECRET }) }] });
    expect(w.asked).toEqual([[COOKIE]]);
    expect(w.repertoire.calls.map((c) => [c.tool, c.args, c.rest])).toEqual([[toolName, '{"id":"P-1"}', [null, null, null]]]);
    const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
    if (!keys.ok) throw new Error("keys");
    const v = await verifyClaims(w.repertoire.calls[0]?.signed ?? "", keys.value, "repertoire", Math.floor(Date.now() / 1000));
    expect(v.ok && v.value.claims).toMatchObject({ subject: OWNER, grant: "owner-page", scopes: ["repertoire:review"], request: RID });
  });

  it("given the closed list, then these six and the two that need a Confirmation are all of it, and it says which write", () => {
    for (const [name, toolName, writes] of LIST) expect(ownerPageCall(name)).toMatchObject({ ok: true, value: { tool: toolName, writes } });
    for (const name of NOT_HERE) expect(ownerPageCall(name).ok).toBe(true);
  });

  it.each([...NOT_HERE, "lessons_nope", "repertoire.review_pile", "repertoire.read", "Lessons_pile", "lessons_pile ", "", "__proto__", 7, null, ["lessons_pile"]])("given %j, which this door doesn't take, then it is refused before anything is asked", async (name) => {
    const w = await world();
    expect(await callText(w, { name })).toBe('{"answer":"refused"}');
    expect([w.asked, w.counted, w.reg.reads.count, w.repertoire.calls]).toEqual([[], [], 0, []]);
  });

  it("given an agent's token with everything the Owner can hold, or naming the Page Scopes, when it calls a review Tool at /mcp, then it is a Tool that doesn't exist", async () => {
    const w = await world();
    const scopes = "repertoire:curate repertoire:propose repertoire:read repertoire:shelf";
    const h = await harness(w.env, { authority: testAuthority({ owner: { subject: OWNER, scopes }, asks: { subject: OWNER, scopes: "repertoire:confirmed repertoire:read repertoire:review" } }) });
    const ask = async (name: string, token: string) => {
      const c = modernCall(name, {});
      return (await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken(token)}` })).text();
    };
    const unknown = await ask("repertoire.nope", "owner");
    for (const t of REVIEW.tools.slice(1)) {
      expect(await ask(t.name, "owner"), t.name).toBe(unknown);
      expect(await ask(t.name, "asks"), t.name).not.toContain(SECRET);
    }
    expect(w.repertoire.calls).toEqual([]);
  });
});

describe("security: no live Owner session, one answer, and nothing learnt of any Motif", () => {
  const OUT = '{"answer":"signed_out"}';
  const wrong = [undefined, null, "", 7, COOKIE.slice(0, -1), `${COOKIE}; ${COOKIE}`, `${COOKIE}; __Host-fermata-grants=x`, ` ${COOKIE}`, COOKIE.replace("owner", "grants")];

  it("given a cookie that is missing or of the wrong shape, then it is signed_out whatever the name and arguments are, and Fermata isn't asked", async () => {
    const w = await world();
    for (const cookie of wrong) {
      for (const ask of [{}, { name: "lessons_nope" }, { name: "lessons_fix" }, { args: "[" }, { deadlineMs: 0 }]) {
        // callText fills in a cookie that is undefined, so the core is asked itself.
        const { name = "lessons_pile", args = "{}", deadlineMs = 1_000 } = ask as Ask;
        const got = await createOwnerPageCalls().call(w.env, w.ctx, cookie, { name, argsJson: args, deadlineMs, requestId: RID });
        expect(new TextDecoder().decode(got), JSON.stringify([cookie, ask])).toBe(OUT);
      }
    }
    expect([w.asked, w.repertoire.calls]).toEqual([[], []]);
  });

  it.each<[string, () => unknown]>([
    ["refuses", () => ({ ok: false })],
    ["throws", () => Promise.reject(new Error(COOKIE))],
    ["answers nothing", () => undefined],
    ["answers in text", () => JSON.stringify(session())],
    ["answers with no Subject", () => ({ ok: true })],
    ["answers a Subject that isn't text", () => ({ ...session(), subjectId: [OWNER] })],
    ["says yes in another way", () => ({ ...session(), ok: "true" })],
    ["answers a Visitor's Subject", () => session(TEST_SUBJECT)],
    ["answers the chat Subject", () => session("chat")],
    ["answers no SubjectId", () => session("owner")],
  ])("given Fermata %s, then it is signed_out, the same bytes for a Motif that is Disabled, and no Motif is contacted", async (_, answer) => {
    for (const steps of [ON, [...ON, disable("repertoire")]]) {
      const w = await world({}, ...steps);
      w.fermata.answer = answer;
      expect(await callText(w, { deadlineMs: 150 })).toBe(OUT);
      expect([w.asked.length, w.counted, w.reg.reads.count, w.repertoire.calls]).toEqual([1, [], 0, []]);
    }
  });

  it.each<[string, unknown]>([["missing", undefined], ["null", null], ["without the method", {}]])("given a binding to Fermata that is %s, then the same", async (_, FERMATA_OWNER_PAGES) => {
    const w = await world({ FERMATA_OWNER_PAGES });
    expect(await callText(w)).toBe(OUT);
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given no Owner is configured, then nobody is signed in; given a broken setting, then the pages are unavailable, Fermata not asked", async () => {
    const none = await world({ CADENCE_OWNER_SUBJECT_ID: undefined });
    expect(await callText(none)).toBe(OUT);
    for (const setting of ["", "chat", "{{owner-subject-id}}", 7]) {
      const w = await world({ CADENCE_OWNER_SUBJECT_ID: setting });
      expect(await callText(w), String(setting)).toBe('{"answer":"unavailable"}');
      expect(w.asked).toEqual([]);
    }
  });
});

describe("security: sizes", () => {
  const sized = (bytes: number) => `{"t":"${"x".repeat(bytes - 8)}"}`;

  it("given arguments up to 64 KiB, then they pass, and one byte more is refused with nothing asked", async () => {
    const w = await world();
    expect(MAX_OWNER_PAGE_ARGS_BYTES).toBe(65_536);
    expect((await call(w, { args: sized(65_536) })).answer).toBe("ok");
    expect(w.asked).toHaveLength(1);
    expect((await call(w, { args: sized(65_537) })).answer).toBe("refused");
    expect((await call(w, { args: `{"t":"${"é".repeat(32_765)}"}` })).answer).toBe("refused");
    expect([w.asked.length, w.repertoire.calls.length]).toEqual([1, 1]);
  });

  it("given arguments that grow past the limit when written again, then they are refused too", async () => {
    const w = await world();
    const args = `{"t":[${"1e20,".repeat(10_000)}1]}`;
    expect(args.length).toBeLessThan(MAX_OWNER_PAGE_ARGS_BYTES);
    expect((await call(w, { args })).answer).toBe("refused");
    expect(w.repertoire.calls).toEqual([]);
  });

  it.each(["", "null", "[]", '"x"', "7", "{", undefined, { t: 1 }])("given arguments that are no JSON object, %j, then they are refused", async (args) => {
    const w = await world();
    const got = await createOwnerPageCalls().call(w.env, w.ctx, COOKIE, { name: "lessons_pile", argsJson: args, deadlineMs: 1_000, requestId: RID });
    expect(new TextDecoder().decode(got)).toBe('{"answer":"refused"}');
    expect(w.asked).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity, "1000", null])("given the deadline %j, then it is refused", async (deadlineMs) => {
    const w = await world();
    expect((await call(w, { deadlineMs })).answer).toBe("refused");
    expect(w.asked).toEqual([]);
  });

  it("given an answer up to 2 MiB, then it passes; given one byte more, then the call failed and nothing of it is passed on", async () => {
    const w = await world();
    const room = MAX_OWNER_PAGE_ANSWER_BYTES - ok("").length;
    expect(MAX_OWNER_PAGE_ANSWER_BYTES).toBe(2_097_152);
    w.repertoire.answer = () => ok("y".repeat(room));
    expect((await call(w)).content?.[0]?.text).toHaveLength(room + 2);
    w.repertoire.answer = () => ok("y".repeat(room + 1));
    expect(await callText(w)).toBe('{"answer":"failed"}');
    w.repertoire.answer = () => ok("é".repeat(room / 2 + 1));
    expect(await callText(w)).toBe('{"answer":"failed"}');
  });
});

describe("security: the log says what happened, and never what was sent", () => {
  it.each<[string, Ask, (w: World) => void, string, string, string | null]>([
    ["goes well", {}, () => undefined, "ok", "owner-page:lessons_pile", "repertoire"],
    ["has no cookie of the right shape", { cookie: `${COOKIE}x` }, () => undefined, "refused", "owner-page:cookie", null],
    ["names no call", { name: COOKIE }, () => undefined, "refused", "owner-page:unknown_call", null],
    ["needs a Confirmation", { name: "lessons_fix" }, () => undefined, "refused", "owner-page:lessons_fix:needs_confirmation", "repertoire"],
    ["has bad arguments", { args: `{"t":"${SECRET}"` }, () => undefined, "refused", "owner-page:lessons_pile:arguments", "repertoire"],
    ["has no session", {}, (w) => (w.fermata.answer = () => ({ ok: false })), "refused", "owner-page:lessons_pile:session", "repertoire"],
    ["is another person's", {}, (w) => (w.fermata.answer = () => session(TEST_SUBJECT)), "refused", "owner-page:lessons_pile:not_owner", "repertoire"],
    ["meets a Fermata that throws", {}, (w) => (w.fermata.answer = () => Promise.reject(new Error(COOKIE))), "refused", "owner-page:lessons_pile:fermata_unavailable", "repertoire"],
    ["meets an error", {}, (w) => (w.repertoire.answer = () => err("internal")), "tool_error", "owner-page:lessons_pile:motif:internal", "repertoire"],
    ["meets a throw", {}, (w) => (w.repertoire.answer = () => Promise.reject(new Error(SECRET))), "motif_error", "owner-page:lessons_pile:transport", "repertoire"],
    ["meets nonsense", {}, (w) => (w.repertoire.answer = () => SECRET), "bad_answer", "owner-page:lessons_pile:malformed", "repertoire"],
  ])("given a call that %s, then one line says so, with no cookie, name, argument or answer in any line", async (_, ask, arrange, outcome, reason, named) => {
    const w = await world();
    arrange(w);
    const { records, lines } = await logsOf(() => call(w, { args: `{"t":"${SECRET}"}`, ...ask }));
    expect(mine(records).map((r) => [r.request_id, r.outcome, r.reason, r.motif ?? null])).toEqual([[RID, outcome, reason, named]]);
    const all = lines.join("\n");
    for (const text of [SECRET, "s3cret", "__Host", OWNER]) expect(all).not.toContain(text);
  });
});

describe("what the page is told of a Motif that can't be called", () => {
  it.each<[string, Step[], string]>([
    ["Disabled", [...ON, disable("repertoire")], "disabled"],
    ["Offline", [...ON, DOWN, DOWN, DOWN], "offline"],
    ["not in the registry", [probe({})], "unavailable"],
    ["without the Tool", online({ ...REVIEW, tools: REVIEW.tools.slice(0, 1) }), "unavailable"],
    ["with the Tool under another Scope", online({ ...REVIEW, tools: REVIEW.tools.map((t) => ({ ...t, required_scope: "repertoire:read" })) }), "unavailable"],
  ])("given Repertoire %s, then the answer says so, and it isn't called", async (_, steps, answer) => {
    const w = await world({}, ...steps);
    expect(await callText(w)).toBe(JSON.stringify({ answer }));
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given a registry that can't be read, or a copy too old, then unavailable", async () => {
    const w = await world();
    w.reg.breakWith("throw");
    expect((await call(w)).answer).toBe("unavailable");
    w.reg.breakWith(null);
    advance(MAX_AGE_MS);
    expect((await call(w)).answer).toBe("ok");
    w.reg.breakWith("throw");
    advance(MAX_AGE_MS * 3);
    expect((await call(w)).answer).toBe("unavailable");
  });

  it.each<[string, Record<string, unknown>]>([
    ["environment", { POLYPHONY_ENVIRONMENT: "elsewhere" }],
    ["config", { CADENCE_ISSUER: undefined }],
    ["Health policy", { CADENCE_HEALTH_POLICY: undefined }],
    ["limiter", { GRANT_LIMIT: undefined }],
    ["limiter's answer", { GRANT_LIMIT: { limit: async () => ({ success: "yes" }) } }],
  ])("given no usable %s, then unavailable, and no Motif is called", async (_, overrides) => {
    const w = await world(overrides);
    expect((await call(w, { deadlineMs: 200 })).answer).toBe("unavailable");
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given the limit is used up, then busy, before the registry is read; the count is one for all of these calls", async () => {
    const keys: string[] = [];
    const w = await world({ GRANT_LIMIT: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } });
    expect(await callText(w)).toBe('{"answer":"busy"}');
    expect(await callText(w, { name: "lessons_choose" })).toBe('{"answer":"busy"}');
    expect([keys, w.reg.reads.count, w.repertoire.calls]).toEqual([["grant:owner-page", "grant:owner-page"], 0, []]);
  });
});

describe("the page's deadline holds each wait before the Motif", () => {
  const DEADLINE_MS = 150;
  const LATE_MS = 1_200;
  const late = <T>(value: T): Promise<T> => new Promise((r) => setTimeout(() => r(value), LATE_MS));
  const never = () => new Promise<never>(() => undefined);

  // A late answer is a good one, so only the clock can refuse it.
  const WAITS: [string, string, (w: World, silent: boolean) => void][] = [
    ["Fermata's session", "signed_out", (w, silent) => (w.fermata.answer = () => (silent ? never() : late(session())))],
    ["the limiter", "unavailable", (w, silent) => (w.env["GRANT_LIMIT"] = { limit: () => (silent ? never() : late({ success: true })) })],
    ["the registry", "unavailable", (w, silent) => {
      const { ns } = w.reg;
      w.env["REGISTRY"] = { getByName: () => ({ snapshot: async () => (silent ? never() : late(await ns.getByName("x").snapshot())) }) };
    }],
  ];
  const CASES = WAITS.flatMap(([what, answer, arrange]) => [true, false].flatMap((silent) => ["lessons_pile", "lessons_choose"].map((name) => [what, silent ? "never answers" : "answers well but too late", name, answer, (w: World) => arrange(w, silent)] as const)));

  it.each(CASES)("given %s %s, when a page asks for %s, then it is told %s in time, and no Motif is contacted", async (_what, _how, name, answer, arrange) => {
    const w = await world();
    arrange(w);
    const started = Date.now();
    expect(await callText(w, { name, deadlineMs: DEADLINE_MS })).toBe(JSON.stringify({ answer }));
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(DEADLINE_MS - 5);
    expect(took).toBeLessThan(LATE_MS / 2);
    expect(w.repertoire.calls).toEqual([]);
  });
});

describe("how a call that was sent ends", () => {
  const form = JSON.stringify({ kind: "input_required", inputRequests: {}, requestState: SECRET });

  it.each<[string, () => string | Promise<string>, string, string]>([
    ["an error", () => err("not_found"), "failed", "failed"],
    ["a form", () => form, "failed", "failed"],
    ["markup", () => `<b>${SECRET}</b>`, "failed", "failed"],
    ["content that isn't text", () => JSON.stringify({ kind: "ok", content: [{ type: "image", data: SECRET }] }), "failed", "failed"],
    ["something that isn't text", () => ({ kind: "ok" }) as unknown as string, "failed", "failed"],
    ["a throw", () => Promise.reject(new Error(SECRET)), "failed", "maybe_done"],
    ["nothing in time", () => after(600, ok("late")), "slow", "maybe_done"],
  ])("given Repertoire answers %s, then a read is told so, a write only what is true, and nothing it said is passed on", async (_, answer, read, write) => {
    const w = await world();
    w.repertoire.answer = answer;
    // The manifest's hints say the opposite for these two: the closed list decides.
    expect(await callText(w, { name: "lessons_pile", deadlineMs: 200 })).toBe(JSON.stringify({ answer: read }));
    expect(await callText(w, { name: "lessons_choose", deadlineMs: 200 })).toBe(JSON.stringify({ answer: write }));
    expect(w.repertoire.calls).toHaveLength(2);
  });

  it("given the page's deadline, then it covers Fermata and the Motif together, and Cadence's own ceiling holds a longer one", async () => {
    const w = await world();
    w.fermata.answer = () => new Promise((r) => setTimeout(() => r(session()), 150));
    w.repertoire.answer = () => after(200, ok("late"));
    const started = Date.now();
    expect((await call(w, { deadlineMs: 250 })).answer).toBe("slow");
    expect(Date.now() - started).toBeLessThan(345);
    expect((await call(w, { deadlineMs: 60_000, ceilingMs: 250 })).answer).toBe("slow");
  });

  it("given the time is up before a write is sent, then the answer is slow and not maybe_done, and the Motif isn't called", async () => {
    const w = await world();
    const clock = Date.now;
    // The registry's answer comes with the clock past the deadline.
    const { ns } = w.reg;
    w.env["REGISTRY"] = { getByName: () => ({ snapshot: async () => { const s = await ns.getByName("x").snapshot(); Date.now = () => clock() + 5_000; return s; } }) };
    expect(await callText(w, { name: "lessons_choose", deadlineMs: 2_000 })).toBe('{"answer":"slow"}');
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given a write that runs past the deadline, then it is held to its end, and its late line names the call and nothing it said", async () => {
    const w = await world();
    let finish: (t: string) => void = () => undefined;
    w.repertoire.answer = () => new Promise((r) => (finish = r));
    const { records, lines } = await logsOf(async () => {
      expect((await call(w, { name: "lessons_choose", deadlineMs: 150 })).answer).toBe("maybe_done");
      const held = w.waits.at(-1) as Promise<unknown>;
      expect(await Promise.race([held.then(() => "ended"), after(50, "held")])).toBe("held");
      finish(ok(SECRET));
      await held;
    });
    expect(mine(records).map((r) => [r.outcome, r.reason, r.request_id])).toEqual([
      ["motif_timeout", "owner-page:lessons_choose:deadline", RID],
      ["motif_late", "owner-page:lessons_choose:ok", RID],
    ]);
    expect(lines.join("\n")).not.toContain(SECRET);
  });

  it("given a fault of Cadence's own, then before the call is sent it is unavailable, and after it a write is maybe_done", async () => {
    const w = await world();
    const broken = { waitUntil: () => { throw new Error(COOKIE); } };
    const { result, records, lines } = await logsOf(() => callText({ env: w.env, ctx: broken }));
    expect(result).toBe('{"answer":"unavailable"}');
    expect(mine(records).map((r) => [r.outcome, r.reason])).toEqual([["error", "owner-page:lessons_pile:exception"]]);
    expect(lines.join("\n")).not.toContain("__Host");
    expect(w.repertoire.calls).toEqual([]);

    // The last time the binding is read is to send the call: that one breaks.
    const binding = w.env["MOTIF_REPERTOIRE"];
    let [reads, breakAt] = [0, Infinity];
    Object.defineProperty(w.env, "MOTIF_REPERTOIRE", { enumerable: true, get: () => { if (++reads === breakAt) throw new Error(SECRET); return binding; } });
    await call(w);
    reads = 0;
    expect((await call(w)).answer).toBe("ok");
    breakAt = reads;
    reads = 0;
    expect(await callText(w, { name: "lessons_choose" })).toBe('{"answer":"maybe_done"}');
    reads = 0;
    expect(await callText(w)).toBe('{"answer":"failed"}');
  });

  it("given a read, then only the registry's read is handed to waitUntil; given a write, the call too", async () => {
    const w = await world();
    await call(w);
    expect(w.waits).toHaveLength(1);
    await call(w, { name: "lessons_choices" });
    expect(w.waits).toHaveLength(1);
    await call(w, { name: "lessons_continue" });
    expect(w.waits).toHaveLength(2);
  });
});

describe("the breaker that /mcp shares (D-394)", () => {
  const OPEN_AFTER = TEST_HEALTH_POLICY.isolate_open_after;
  const mcp = async (w: World) => {
    const h = await harness(w.env, { authority: testAuthority({ reader: { scopes: "repertoire:read" } }) });
    const c = modernCall("repertoire.read", {});
    return (await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("reader")}` })).text();
  };

  it("given page after page that times out, a write's too, then /mcp still reaches the Motif", async () => {
    const w = await world();
    w.repertoire.answer = () => after(400, ok("late"));
    for (let i = 0; i < OPEN_AFTER * 2; i++) await call(w, { name: i % 2 === 0 ? "lessons_pile" : "lessons_choose", deadlineMs: 40 });
    w.repertoire.answer = () => ok({ said: SECRET });
    expect(await mcp(w)).toContain(SECRET);
    expect((await call(w)).answer).toBe("ok");
  });

  it("given a Motif that throws again and again, then its breaker opens: the page is told offline, and it is left alone", async () => {
    const w = await world();
    w.repertoire.answer = () => Promise.reject(new Error("down"));
    for (let i = 0; i < OPEN_AFTER; i++) expect((await call(w)).answer).toBe("failed");
    const before = w.repertoire.calls.length;
    w.repertoire.answer = () => ok({ said: SECRET });
    expect((await call(w)).answer).toBe("offline");
    expect(await mcp(w)).not.toContain(SECRET);
    expect(w.repertoire.calls).toHaveLength(before);
  });

  it("given an answer between throws, an error or one too long, then it closes again", async () => {
    const w = await world();
    for (const answer of [() => err("internal"), () => "z".repeat(MAX_OWNER_PAGE_ANSWER_BYTES + 1)]) {
      w.repertoire.answer = () => Promise.reject(new Error("down"));
      for (let i = 0; i < OPEN_AFTER - 1; i++) await call(w);
      w.repertoire.answer = answer;
      expect((await call(w)).answer).toBe("failed");
    }
    w.repertoire.answer = () => ok("fine");
    expect((await call(w)).answer).toBe("ok");
  });
});

describe("the entrypoint", () => {
  it("given Overture's call, then it answers bytes; and it has no fetch of its own", async () => {
    const w = await world();
    const door = new OwnerPageCalls(createExecutionContext(), w.env as never);
    const bytes = await door.call(COOKIE, "lessons_pile", "{}", 2_000, RID);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(new TextDecoder().decode(bytes))).toMatchObject({ answer: "ok" });
    expect((door as { fetch?: unknown }).fetch).toBeUndefined();
  });
});
