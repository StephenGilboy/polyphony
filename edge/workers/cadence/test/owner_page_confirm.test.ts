// CAD-0014 PR 4: OwnerPageCalls.confirm and .finish, how a list the Owner
// chose is confirmed with a code and then carried out (D-429). The world is
// owner_page_world.ts. Security scenarios first (D-35).
import { TEST_SUBJECT, namedCall } from "@polyphony/testkit/claims";
import { createExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_OWNER_PAGE_ANSWER_BYTES, MIN_CARRY_OUT_MS } from "../src/domain/limits.ts";
import { usedAs } from "../src/domain/owner_page.ts";
import { OwnerPageCalls } from "../src/index.ts";
import { logsOf } from "./helpers.ts";
import { type Ask, COOKIE, COUNTS, DIGEST, DOWN, KIND, LIST, NOT_FIXED, ON, OWNER, REFERENCE, REVIEW, type World, call, claimsOf, confirm, confirmText, finish, finishText, fixed, mine, onStillClock, online, session, silentFor, takes, world } from "./owner_page_world.ts";
import { RID, SECRET, err, ok } from "./page_read_world.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { FRESH_MS, MAX_AGE_MS, type Step, advance, disable, resetClock } from "./registry/states.ts";

afterEach(resetClock);

const DOORS = [["confirm", confirmText], ["finish", finishText]] as const;
const told = (answer: string) => JSON.stringify({ answer });
/** A Motif's answer of several content items. */
const items = (...texts: string[]) => JSON.stringify({ kind: "ok", content: texts.map((text) => ({ type: "text", text })) });

describe("security: confirm opens a Confirmation of what the Motif fixed, and of nothing else", () => {
  it("given the choices are fixed, then Fermata is asked with the Motif's own digest and counts, and the page gets the reference and the counts", async () => {
    const w = await world();
    const args = JSON.stringify({ hash: "h", digest: "b".repeat(64), counts: { publish: 9 }, kind: "other" });
    expect(await confirm(w, { args })).toEqual({ answer: "ok", reference: REFERENCE, counts: COUNTS });
    expect(w.opened).toEqual([[COOKIE, KIND, DIGEST, COUNTS]]);
    expect([w.order, w.used, w.counted]).toEqual([["session", "open"], [], ["grant:owner-page"]]);
    expect(w.repertoire.calls.map((c) => [c.tool, c.args])).toEqual([["repertoire.review_fix", args]]);
    expect(await claimsOf(w)).toMatchObject({ subject: OWNER, grant: "owner-page", scopes: ["repertoire:review"], request: RID });
  });

  it("given the Motif can't fix the list, then the page gets its reasons as they are, and no Confirmation is opened", async () => {
    const w = await world();
    w.repertoire.answer = () => ok(NOT_FIXED);
    expect(await confirm(w)).toEqual({ answer: "not_fixed", content: [{ type: "text", text: JSON.stringify(NOT_FIXED) }] });
    expect(w.opened).toEqual([]);
  });

  it.each<[string, () => string]>([
    ["more than 999 to publish", () => ok(fixed({ ...COUNTS, publish: 1_000 }))],
    ["more for everyone than it publishes", () => ok(fixed({ ...COUNTS, for_everyone: 4 }))],
    ["nothing to do", () => ok(fixed({ publish: 0, for_everyone: 0, turn_down: 0 }))],
    ["a count too few", () => ok(fixed({ publish: 3, for_everyone: 1 }))],
    ["a count of its own", () => ok(fixed({ ...COUNTS, [SECRET]: 1 }))],
    ["a digest that is none", () => ok(fixed(COUNTS, DIGEST.toUpperCase()))],
    ["both answers at once", () => ok({ ...fixed(), ...NOT_FIXED })],
    ["neither answer", () => ok({ said: SECRET })],
    ["reasons that are no object", () => ok({ not_fixed: SECRET })],
    ["a member twice", () => items(`{"not_fixed":{},"not_fixed":{}}`)],
    ["text that is no JSON", () => items(SECRET)],
    ["a second item beside a fixed list", () => items(JSON.stringify(fixed()), SECRET)],
    ["a second item beside its reasons", () => items(JSON.stringify(NOT_FIXED), SECRET)],
    ["no item", () => items()],
    ["an error", () => err("invalid_arguments")],
    ["a form", () => JSON.stringify({ kind: "input_required", inputRequests: {}, requestState: SECRET })],
    ["reasons too long to read", () => ok({ not_fixed: { why: "y".repeat(MAX_OWNER_PAGE_ANSWER_BYTES) } })],
  ])("given the Motif answers %s, then it failed, nothing it said is passed on, and Fermata isn't asked to open anything", async (_, answer) => {
    const w = await world();
    w.repertoire.answer = answer;
    expect(await confirmText(w)).toBe(told("failed"));
    expect([w.repertoire.calls.length, w.opened]).toEqual([1, []]);
  });

  it.each([...LIST.map(([name]) => name), "lessons_carry_out", "lessons_nope", "repertoire.review_fix", "", 7, null])("given %j, which opens no Confirmation, then confirm refuses it and nothing is asked", async (name) => {
    const w = await world();
    expect(await confirmText(w, { name })).toBe(told("refused"));
    expect([w.order, w.counted, w.repertoire.calls]).toEqual([[], [], []]);
  });

  it.each<[string, () => unknown]>([
    ["refuses", () => ({ ok: false })],
    ["throws", () => Promise.reject(new Error(COOKIE))],
    ["answers nothing", () => undefined],
    ["answers in text", () => JSON.stringify({ ok: true, reference: REFERENCE })],
    ["says yes in another way", () => ({ ok: "true", reference: REFERENCE })],
    ["answers no reference", () => ({ ok: true })],
    ["answers a reference of the wrong shape", () => ({ ok: true, reference: `${REFERENCE}&x` })],
  ])("given Fermata %s when it is asked to open one, then the page is told signed_out and gets nothing of the list", async (_, opens) => {
    const w = await world();
    w.fermata.opens = opens;
    expect(await confirmText(w)).toBe(told("signed_out"));
    expect([w.opened.length, w.repertoire.calls.length]).toEqual([1, 1]);
  });
});

describe("security: finish carries out what a used Confirmation stands for, once", () => {
  it("given a confirmed reference, then it is used once and the Tool of its kind gets Fermata's digest alone, in claims for exactly that", async () => {
    const w = await world();
    expect(await finish(w)).toEqual({ answer: "ok", content: [{ type: "text", text: JSON.stringify({ said: SECRET }) }] });
    expect(w.used).toEqual([[COOKIE, KIND, REFERENCE]]);
    expect([w.order, w.opened, w.counted]).toEqual([["session", "use", "lockdown"], [], ["grant:owner-page"]]);
    const argsJson = JSON.stringify({ digest: DIGEST });
    expect(w.repertoire.calls.map((c) => [c.tool, c.args, c.rest])).toEqual([["repertoire.review_carry_out", argsJson, [null, null, null]]]);
    const claims = await claimsOf(w);
    expect(claims).toMatchObject({ subject: OWNER, grant: "owner-page", scopes: ["repertoire:confirmed"], request: RID });
    expect(claims.call).toEqual(await namedCall("repertoire.review_carry_out", { argsJson, metaJson: null, requestState: null, inputResponsesJson: null }));
  });

  it.each<[string, () => unknown, string]>([
    ["refuses", () => ({ ok: false }), "refused"],
    ["throws", () => Promise.reject(new Error(REFERENCE)), "not_done"],
    ["answers nothing", () => undefined, "not_done"],
    ["answers in text", () => JSON.stringify({ ok: true, kind: KIND, digest: DIGEST }), "not_done"],
    ["says yes in another way", () => ({ ok: 1, kind: KIND, digest: DIGEST }), "not_done"],
    ["answers for another kind", () => ({ ok: true, kind: "motif_install", digest: DIGEST }), "not_done"],
    ["answers no digest", () => ({ ok: true, kind: KIND }), "not_done"],
    ["answers a digest that is none", () => ({ ok: true, kind: KIND, digest: DIGEST.slice(1) }), "not_done"],
    ["answers more than a used one's", () => ({ ok: true, kind: KIND, digest: DIGEST, counts: COUNTS }), "not_done"],
  ])("given Fermata %s when it is asked to use one, then no Motif is contacted, and the page isn't told that it is unused", async (_, uses, answer) => {
    const w = await world();
    w.fermata.uses = uses;
    expect(await finishText(w)).toBe(told(answer));
    expect([w.used.length, w.repertoire.calls]).toEqual([1, []]);
  });

  it("given an answer for another kind than the page's, then it isn't one that was used for it", () => {
    const answer = { ok: true, kind: "a", digest: DIGEST };
    expect(usedAs("a", answer)).toEqual({ used: answer });
    expect(usedAs("b", answer)).toBe("unknown");
  });

  it.each<[string, () => unknown]>([
    ["on", () => "on"],
    ["unknown", () => "unknown"],
    ["not answered", () => undefined],
    ["a throw", () => Promise.reject(new Error(SECRET))],
    ["said in another way", () => ({ off: true })],
  ])("given Lockdown is %s once the Confirmation is used, then nothing is sent and the answer is not_done", async (_, lockdown) => {
    const w = await world();
    w.fermata.lockdown = lockdown;
    expect(await finishText(w)).toBe(told("not_done"));
    expect([w.order, w.repertoire.calls]).toEqual([["session", "use", "lockdown"], []]);
  });

  it("given no way to ask about Lockdown, then the same", async () => {
    const w = await world({ FERMATA: undefined });
    expect(await finishText(w)).toBe(told("not_done"));
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given the Motif is Disabled, or the registry's copy grows too old, while the Confirmation is used, then nothing is sent and the page is told of the Motif", async () => {
    for (const [change, laterMs, answer] of [["disable", FRESH_MS, "disabled"], ["break", MAX_AGE_MS * 2, "unavailable"]] as const) {
      const w = await world();
      const other = await world({}, ...ON, disable("repertoire"));
      w.fermata.uses = () => {
        advance(laterMs);
        if (change === "disable") w.env["REGISTRY"] = other.reg.ns;
        else w.reg.breakWith("throw");
        return { ok: true, kind: KIND, digest: DIGEST };
      };
      // The clock runs far past this page's deadline too, so the deadline is as long as it may be.
      expect(await finishText(w, { deadlineMs: MAX_AGE_MS * 10, ceilingMs: MAX_AGE_MS * 10 }), change).toBe(told(answer));
      expect([w.used.length, w.repertoire.calls], change).toEqual([1, []]);
    }
  });
});

describe("security: nothing that could be known before costs the Owner a code", () => {
  it.each<[string, Step[], string]>([
    ["Disabled", [...ON, disable("repertoire")], "disabled"],
    ["Offline", [...ON, DOWN, DOWN, DOWN], "offline"],
    ["without the Tool", online({ ...REVIEW, tools: REVIEW.tools.slice(0, -1) }), "unavailable"],
    ["with the Tool under another Scope", online({ ...REVIEW, tools: REVIEW.tools.map((t) => ({ ...t, required_scope: "repertoire:review" })) }), "unavailable"],
  ])("given Repertoire %s, when a confirmed reference is handed over, then the page is told so and Fermata isn't asked to use it", async (_, steps, answer) => {
    const w = await world({}, ...steps);
    expect(await finishText(w)).toBe(told(answer));
    expect([w.order, w.repertoire.calls]).toEqual([["session"], []]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["no usable environment", { POLYPHONY_ENVIRONMENT: "elsewhere" }, "unavailable"],
    ["no usable config", { CADENCE_ISSUER: undefined }, "unavailable"],
    ["no key to sign with", { CADENCE_SIGNING_KEY: undefined }, "unavailable"],
    ["a broken Owner setting", { CADENCE_OWNER_SUBJECT_ID: "" }, "unavailable"],
    ["no Owner", { CADENCE_OWNER_SUBJECT_ID: undefined }, "signed_out"],
    ["no Health policy", { CADENCE_HEALTH_POLICY: undefined }, "unavailable"],
    ["no limiter", { GRANT_LIMIT: undefined }, "unavailable"],
    ["the limit used up", { GRANT_LIMIT: { limit: async () => ({ success: false }) } }, "busy"],
  ])("given %s, then the same, for confirm too", async (_, overrides, answer) => {
    const w = await world(overrides);
    for (const [door, ask] of DOORS) expect(await ask(w), door).toBe(told(answer));
    expect([w.opened, w.used, w.repertoire.calls]).toEqual([[], [], []]);
  });

  it("given Lockdown, which Fermata's session answers with its refusal, then the page is signed_out and the Confirmation isn't asked for", async () => {
    const w = await world();
    w.fermata.answer = () => ({ ok: false });
    w.fermata.lockdown = () => "on";
    expect(await finishText(w)).toBe(told("signed_out"));
    expect(w.order).toEqual(["session"]);
  });

  it("given too little time to carry it out, then the answer is slow and the Confirmation isn't asked for; given just enough, it is", async () => {
    expect(MIN_CARRY_OUT_MS).toBe(2_000);
    for (const [deadlineMs, answer, order] of [[MIN_CARRY_OUT_MS - 1, "slow", ["session"]], [MIN_CARRY_OUT_MS, "ok", ["session", "use", "lockdown"]]] as const) {
      const w = await world();
      const { got } = await onStillClock(() => finish(w, { deadlineMs }));
      expect([got.answer, w.order]).toEqual([answer, order]);
    }
  });
});

describe("security: no live Owner session, one answer, and nothing asked of a Motif", () => {
  it.each(DOORS)("given a cookie that is missing or of the wrong shape, then %s answers signed_out whatever else was sent, and Fermata isn't asked", async (_, ask) => {
    const w = await world();
    for (const cookie of [undefined, null, "", 7, COOKIE.slice(0, -1), `${COOKIE}; ${COOKIE}`, COOKIE.replace("owner", "grants")]) {
      for (const more of [{}, { name: "lessons_nope", kind: "lessons_nope" }, { args: "[", reference: "x" }, { deadlineMs: 0 }]) expect(await ask(w, { ...more, cookie })).toBe(told("signed_out"));
    }
    expect([w.order, w.counted, w.repertoire.calls]).toEqual([[], [], []]);
  });

  it.each<[string, () => unknown]>([
    ["refuses", () => ({ ok: false })],
    ["throws", () => Promise.reject(new Error(COOKIE))],
    ["answers nothing", () => undefined],
    ["answers a Visitor's Subject", () => session(TEST_SUBJECT)],
    ["answers the chat Subject", () => session("chat")],
  ])("given Fermata %s about the session, then neither door opens, uses or calls anything, also for a Motif that is Disabled", async (_, answer) => {
    for (const steps of [ON, [...ON, disable("repertoire")]]) {
      const w = await world({}, ...steps);
      w.fermata.answer = answer;
      for (const [door, ask] of DOORS) expect(await ask(w), door).toBe(told("signed_out"));
      expect([w.order, w.counted, w.reg.reads.count, w.repertoire.calls]).toEqual([["session", "session"], [], 0, []]);
    }
  });

  it("given a reference of the wrong shape, then the answer is a used or unknown one's, and Fermata isn't asked", async () => {
    const unknown = await world();
    unknown.fermata.uses = () => ({ ok: false });
    const same = await finishText(unknown);
    const w = await world();
    for (const reference of [undefined, null, "", 7, REFERENCE.slice(1), `${REFERENCE}A`, `${REFERENCE.slice(1)}=`, `${REFERENCE}\n`, [REFERENCE]]) expect(await finishText(w, { reference }), String(reference)).toBe(same);
    expect([same, w.order, w.counted]).toEqual([told("refused"), [], []]);
  });

  it("given a kind that isn't listed, bad arguments or a bad deadline, then it is refused and nothing is asked", async () => {
    const w = await world();
    for (const kind of [undefined, null, "", "Lessons_review", "lessons_carry_out", "__proto__", 7, [KIND]]) expect(await finishText(w, { kind }), String(kind)).toBe(told("refused"));
    for (const args of [undefined, "", "[]", "{", `{"t":"${"x".repeat(65_536)}"}`]) expect(await confirmText(w, { args })).toBe(told("refused"));
    for (const deadlineMs of [undefined, 0, -1, 1.5, "5000", Infinity]) for (const [, ask] of DOORS) expect(await ask(w, { deadlineMs })).toBe(told("refused"));
    expect([w.order, w.counted, w.repertoire.calls]).toEqual([[], [], []]);
  });

  it.each<[string, unknown]>([["missing", undefined], ["null", null], ["without the methods", {}]])("given a binding to Fermata that is %s, then signed_out", async (_, FERMATA_OWNER_PAGES) => {
    const w = await world({ FERMATA_OWNER_PAGES });
    for (const [, ask] of DOORS) expect(await ask(w)).toBe(told("signed_out"));
    expect(w.repertoire.calls).toEqual([]);
  });
});

describe("the page's deadline holds every wait", () => {
  const DEADLINE_MS = 3_000;
  const LATE_MS = 9_000;
  /** An answer that never comes, or a good one that comes too late: only the clock can refuse that one. */
  const slow = <T>(silent: boolean, value: T): Promise<T> => (silent ? silentFor(LATE_MS) : takes(LATE_MS, value));
  const slowRegistry = async (w: World, silent: boolean) => {
    const { ns } = w.reg;
    w.env["REGISTRY"] = { getByName: () => ({ snapshot: async () => slow(silent, await ns.getByName("x").snapshot()) }) };
  };
  type Wait = [what: string, answer: string, arrange: (w: World, silent: boolean) => unknown];
  const FIRST: Wait[] = [
    ["Fermata's session", "signed_out", (w, silent) => (w.fermata.answer = () => slow(silent, session()))],
    ["the limiter", "unavailable", (w, silent) => (w.env["GRANT_LIMIT"] = { limit: () => slow(silent, { success: true }) })],
  ];
  const WAITS: [door: "confirm" | "finish", ...Wait, asked: string[], sent: number][] = [
    ...FIRST.map((f) => ["confirm", ...f, ["session"], 0] as [door: "confirm", ...Wait, string[], number]),
    ...FIRST.map((f) => ["finish", ...f, ["session"], 0] as [door: "finish", ...Wait, string[], number]),
    ["confirm", "the Motif", "maybe_done", (w, silent) => (w.repertoire.answer = () => slow(silent, ok(fixed()))), ["session"], 1],
    ["confirm", "Fermata, asked to open one,", "signed_out", (w, silent) => (w.fermata.opens = () => slow(silent, { ok: true, reference: REFERENCE })), ["session", "open"], 1],
    ["finish", "Fermata, asked to use one,", "not_done", (w, silent) => (w.fermata.uses = () => slow(silent, { ok: true, kind: KIND, digest: DIGEST })), ["session", "use"], 0],
    ["finish", "Lockdown's answer", "not_done", (w, silent) => (w.fermata.lockdown = () => slow(silent, "off")), ["session", "use", "lockdown"], 0],
    ["finish", "the Motif", "maybe_done", (w, silent) => (w.repertoire.answer = () => slow(silent, ok("late"))), ["session", "use", "lockdown"], 1],
  ];
  const CASES = WAITS.flatMap(([door, what, answer, arrange, asked, sent]) => [true, false].map((silent) => [door, what, silent ? "never answers" : "answers well but too late", answer, (w: World) => arrange(w, silent), asked, sent] as const));

  it.each(CASES)("%s: given %s %s, then the page is told %s at its deadline, and nothing is asked after that", async (door, _what, _how, answer, arrange, asked, sent) => {
    const w = await world();
    arrange(w);
    const { got, tookMs } = await onStillClock(() => (door === "confirm" ? confirmText : finishText)(w, { deadlineMs: DEADLINE_MS }));
    expect([got, tookMs]).toEqual([told(answer), DEADLINE_MS]);
    expect([w.order, w.repertoire.calls.length]).toEqual([asked, sent]);
  });

  it.each([true, false])("given time goes by step by step, then every wait gets only what is left of one deadline (silent at the end: %s)", async (silent) => {
    const w = await world();
    w.fermata.answer = () => takes(400, session());
    w.fermata.uses = () => takes(700, { ok: true, kind: KIND, digest: DIGEST });
    w.fermata.lockdown = () => takes(900, "off");
    w.repertoire.answer = () => slow(silent, ok("late"));
    const { got, tookMs } = await onStillClock(() => finishText(w, { deadlineMs: DEADLINE_MS }));
    expect([got, tookMs]).toEqual([told("maybe_done"), DEADLINE_MS]);

    const c = await world();
    c.fermata.answer = () => takes(400, session());
    c.repertoire.answer = () => takes(1_500, ok(fixed()));
    c.fermata.opens = () => slow(silent, { ok: true, reference: REFERENCE });
    const opened = await onStillClock(() => confirmText(c, { deadlineMs: DEADLINE_MS }));
    expect([opened.got, opened.tookMs]).toEqual([told("signed_out"), DEADLINE_MS]);
  });

  // The first view is read before the use, and the copy is due again only after it: the use takes the clock past its age.
  const T0 = Math.ceil(Date.now() / 1000) * 1000;
  const warm = async () => {
    const w = await world();
    await onStillClock(() => call(w), T0);
    w.repertoire.calls.length = 0;
    w.order.length = 0;
    expect(w.reg.reads.count).toBe(1);
    w.fermata.uses = () => takes(500, { ok: true, kind: KIND, digest: DIGEST });
    return w;
  };
  const JUST_FRESH = T0 + FRESH_MS - 100;

  it.each([true, false])("finish: given the registry is due again after the use and doesn't answer in time (silent: %s), then not_done at the deadline and nothing is sent", async (silent) => {
    const w = await warm();
    await slowRegistry(w, silent);
    // Shorter than a registry read's own limit, so that only the page's time can end this wait.
    const { got, tookMs } = await onStillClock(() => finishText(w, { deadlineMs: 1_500, minCarryOutMs: 1_000 }), JUST_FRESH);
    expect([got, tookMs]).toEqual([told("not_done"), 1_500]);
    expect([w.order, w.repertoire.calls]).toEqual([["session", "use", "lockdown"], []]);
  });

  it("finish: given a Disable that lands while the Confirmation is used, then the registry is asked as of that moment, and nothing is sent", async () => {
    const w = await warm();
    const other = await world({}, ...ON, disable("repertoire"));
    w.env["REGISTRY"] = other.reg.ns;
    const { got } = await onStillClock(() => finishText(w), JUST_FRESH);
    expect([got, other.reg.reads.count, w.order, w.repertoire.calls]).toEqual([told("disabled"), 1, ["session", "use", "lockdown"], []]);
  });

  it("finish: given the use and what follows take a while, then the claims' time starts after it", async () => {
    const w = await warm();
    w.repertoire.answer = async () => ok((await claimsOf(w)).issued_at);
    const { got } = await onStillClock(() => finish(w), T0);
    expect(got.answer).toBe("ok");
    const slower = await warm();
    slower.repertoire.answer = async () => ok((await claimsOf(slower)).issued_at);
    slower.fermata.uses = () => takes(3_000, { ok: true, kind: KIND, digest: DIGEST });
    const later = await onStillClock(() => finish(slower), T0);
    expect(Number(later.got.content?.[0]?.text) - Number(got.content?.[0]?.text)).toBe(3);
  });
});

describe("how a call that was sent ends", () => {
  it.each<[string, () => string | Promise<string>, string]>([
    ["an error", () => err("not_found"), "failed"],
    ["markup", () => `<b>${SECRET}</b>`, "failed"],
    ["too much", () => ok("y".repeat(MAX_OWNER_PAGE_ANSWER_BYTES)), "failed"],
    ["a throw", () => Promise.reject(new Error(SECRET)), "maybe_done"],
  ])("given Repertoire answers %s, then either door says only what is true", async (_, answer, said) => {
    const w = await world();
    w.repertoire.answer = answer;
    for (const [door, ask] of DOORS) expect(await ask(w), door).toBe(told(said));
    expect([w.repertoire.calls.length, w.opened]).toEqual([2, []]);
  });

  it.each(DOORS)("given a write through %s that runs past the deadline, then it is held to its end", async (_, ask) => {
    const w = await world();
    let end: (t: string) => void = () => undefined;
    const answered = new Promise<string>((r) => (end = r));
    w.repertoire.answer = async () => await takes(5_000, answered);
    const { records } = await logsOf(async () => {
      expect((await onStillClock(() => ask(w, { deadlineMs: 4_000 }))).got).toBe(told("maybe_done"));
      end(ok(SECRET));
      await w.waits.at(-1);
    });
    expect(mine(records).map((r) => r.outcome)).toEqual(["motif_timeout", "motif_late"]);
  });

  it("given a fault of Cadence's own, then the answer goes by how far the call got", async () => {
    /** The env with its `nth` read of `name` breaking. */
    const breaking = async (name: string, nth: number) => {
      const w = await world();
      const value = w.env[name];
      let reads = 0;
      Object.defineProperty(w.env, name, { enumerable: true, get: () => { if (++reads === nth) throw new Error(COOKIE); return value; } });
      return { w, reads: () => reads };
    };
    const whole = await breaking("MOTIF_REPERTOIRE", Infinity);
    expect((await finish(whole.w)).answer).toBe("ok");
    const last = whole.reads();
    // Before the use, after it, and as the call is sent.
    const seen: string[] = [];
    for (let nth = 1; nth <= last; nth++) {
      const { w } = await breaking("MOTIF_REPERTOIRE", nth);
      const answer = (await finish(w)).answer;
      seen.push(`${answer}:${w.used.length}`);
    }
    expect(new Set(seen)).toEqual(new Set(["unavailable:0", "not_done:1", "maybe_done:1"]));
    expect(seen.at(-1)).toBe("maybe_done:1");
    const { w } = await breaking("FERMATA", 1);
    expect(await finishText(w)).toBe(told("not_done"));
    expect(w.repertoire.calls).toEqual([]);
  });

  it("given the claims can't be signed, then nothing is sent: not_done once a Confirmation is used, unavailable when none was", async () => {
    const w = await world();
    // Cadence signs once to try its key when it first reads it, so that is done before signing breaks.
    await call(w);
    w.repertoire.calls.length = 0;
    const sign = vi.spyOn(crypto.subtle, "sign").mockRejectedValue(new Error(SECRET));
    try {
      expect(await finishText(w)).toBe(told("not_done"));
      expect(await confirmText(w)).toBe(told("unavailable"));
    } finally {
      sign.mockRestore();
    }
    expect([w.used.length, w.opened, w.repertoire.calls]).toEqual([1, [], []]);
  });

  it("given page after page that times out, then the breaker /mcp shares stays closed", async () => {
    const w = await world();
    w.repertoire.answer = () => takes(9_000, ok("late"));
    for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after; i++) for (const [, ask] of DOORS) await onStillClock(() => ask(w, { deadlineMs: 3_000 }));
    w.repertoire.answer = () => ok({ said: SECRET });
    expect((await finish(w)).answer).toBe("ok");
  });
});

describe("security: the log says what happened, and never what was sent", () => {
  it.each<[string, "confirm" | "finish", Ask, (w: World) => unknown, string, string]>([
    ["opens one", "confirm", {}, () => undefined, "ok", "lessons_fix"],
    ["finds the list changed", "confirm", {}, (w) => (w.repertoire.answer = () => ok(NOT_FIXED)), "ok", "lessons_fix:not_fixed"],
    ["can't read the list", "confirm", {}, (w) => (w.repertoire.answer = () => ok(fixed({ [SECRET]: 1 }))), "bad_answer", "lessons_fix:confirmation_wanted"],
    ["names a call that opens nothing", "confirm", { name: "lessons_pile" }, () => undefined, "refused", "lessons_pile:opens_nothing"],
    ["isn't allowed to open one", "confirm", {}, (w) => (w.fermata.opens = () => ({ ok: false })), "refused", "lessons_fix:open_refused"],
    ["hears nothing about opening one", "confirm", {}, (w) => (w.fermata.opens = () => Promise.reject(new Error(COOKIE + DIGEST))), "refused", "lessons_fix:open_unanswered"],
    ["carries one out", "finish", {}, () => undefined, "ok", "lessons_carry_out"],
    ["sends a kind that isn't listed", "finish", { kind: REFERENCE }, () => undefined, "refused", "unknown_kind"],
    ["sends a reference of the wrong shape", "finish", { reference: `${REFERENCE}x` }, () => undefined, "refused", "lessons_carry_out:reference"],
    ["is refused the use", "finish", {}, (w) => (w.fermata.uses = () => ({ ok: false })), "refused", "lessons_carry_out:use_refused"],
    ["hears nothing about the use", "finish", {}, (w) => (w.fermata.uses = () => Promise.reject(new Error(REFERENCE))), "refused", "lessons_carry_out:use_unanswered"],
    ["meets Lockdown after the use", "finish", {}, (w) => (w.fermata.lockdown = () => "on"), "lockdown", "lessons_carry_out:lockdown"],
    ["can't read what was used", "finish", {}, (w) => (w.fermata.uses = () => ({ ok: true, kind: KIND, digest: SECRET })), "internal", "lessons_carry_out:carry_out:InvalidConfirmation"],
  ])("given a call that %s, then one line says so, with no cookie, reference, digest, argument or answer in any line", async (_, door, ask, arrange, outcome, reason) => {
    const w = await world();
    arrange(w);
    const { records, lines } = await logsOf(() => (door === "confirm" ? confirm : finish)(w, { args: `{"t":"${SECRET}"}`, ...ask }));
    expect(mine(records).map((r) => [r.request_id, r.outcome, r.reason])).toEqual([[RID, outcome, `owner-page:${reason}`]]);
    const all = lines.join("\n");
    for (const text of [SECRET, "s3cret", "__Host", OWNER, DIGEST]) expect(all).not.toContain(text);
  });
});

describe("the entrypoint", () => {
  it("given Overture confirms a list and finishes it, then both answer bytes", async () => {
    const w = await world();
    const door = new OwnerPageCalls(createExecutionContext(), w.env as never);
    const read = (b: Uint8Array) => (expect(b).toBeInstanceOf(Uint8Array), JSON.parse(new TextDecoder().decode(b)) as unknown);
    expect(read(await door.confirm(COOKIE, "lessons_fix", '{"id":"P-1"}', 5_000, RID))).toEqual({ answer: "ok", reference: REFERENCE, counts: COUNTS });
    expect(w.repertoire.calls[0]?.args).toBe('{"id":"P-1"}');
    expect(read(await door.finish(COOKIE, KIND, REFERENCE, 5_000, RID))).toMatchObject({ answer: "ok" });
    expect(w.used).toEqual([[COOKIE, KIND, REFERENCE]]);
  });
});
