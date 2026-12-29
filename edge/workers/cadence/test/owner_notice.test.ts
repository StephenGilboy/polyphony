// FER-0027 PR 2 (D-467): Cadence gives the Owner notice before a call that
// can change the public blog, and says how it ended. In process, with Fugue
// and Fermata as stand-ins whose every step the test ends by hand; Fugue's
// own answers are motif-fugue's test/owner_notice.test.ts. Security first.
import { CONTRACT_VERSION, ownerPageCall } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { describe, expect, it } from "vitest";
import { NOTICED_TOOLS, endOf, slugOf } from "../src/domain/owner_notice.ts";
import { type FermataBinding, fermataAuthority } from "../src/shell/auth/fermata.ts";
import { type TokenAuthority, authorityFor } from "../src/shell/authority.ts";
import { sendCall } from "../src/shell/call_motif.ts";
import { type CadenceOptions, createCadence } from "../src/shell/mcp.ts";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";
import { answered, envWith, probe, registryWith, tool } from "./registry/states.ts";

const SLUG = "a-private-looking-slug";
const NO_NOTICE = { content: [{ type: "text", text: "Nothing was changed: a note for the Owner about this change couldn't be stored. Try again in a few minutes." }], isError: true };
const FAILED = { content: [{ type: "text", text: "The tool failed." }], isError: true };
const ok = (value: unknown) => JSON.stringify({ kind: "ok", content: [{ type: "text", text: JSON.stringify(value) }] });
const err = (code: string) => JSON.stringify({ kind: "err", code, message: "words" });
const DONE = ok({ done: true, slug: SLUG, generation: 3 });

const OTHERS = ["fugue.draft_post", "fugue.discard_draft", "fugue.restore_version", "fugue.draft_link"];
const manifestWith = (scope: string, hints: Record<string, boolean>) =>
  JSON.stringify({ motif: "fugue", contract: CONTRACT_VERSION, tools: [...NOTICED_TOOLS, ...OTHERS].map((t) => ({ ...tool(t, scope), annotations: hints })) });
const MANIFEST = manifestWith("fugue:write", { destructiveHint: true });

type Settled = { id: string; end: string };
type Options = {
  /** What Fermata does with a notice: stores it, refuses, throws, or whatever the test gives. */
  open?: () => Promise<boolean>;
  settle?: () => Promise<boolean>;
  /** What Fugue answers. */
  answer?: () => Promise<string>;
  manifest?: string;
} & Partial<CadenceOptions>;

/** Cadence, a Fugue and a Fermata that write down, in one list, each thing that happens. */
async function world({ open = async () => true, settle = async () => true, answer = async () => DONE, manifest = MANIFEST, ...options }: Options = {}) {
  const steps: string[] = [];
  const opened: unknown[][] = [];
  const settled: Settled[] = [];
  const good = testAuthority({ writer: { scopes: "fugue:read fugue:write" } });
  const authority: TokenAuthority = {
    ...good,
    openNotice: async (...a) => {
      steps.push("open");
      opened.push(a);
      const stored = await open();
      steps.push("opened");
      return stored;
    },
    settleNotice: async (id, end) => {
      steps.push(`settle ${end}`);
      settled.push({ id, end });
      return settle();
    },
  };
  const fugue = {
    manifest: async () => manifest,
    call: async () => {
      steps.push("call");
      return answer();
    },
  };
  const env = envWith({ MOTIF_FUGUE: fugue });
  env["REGISTRY"] = (await registryWith(env, ...[1, 2, 3].map(() => probe({ MOTIF_FUGUE: answered(manifest) })))).ns;
  const h = await harness(env, { authority, ...options });
  return { env, h, steps, opened, settled, calls: () => steps.filter((s) => s === "call").length };
}
type World = Awaited<ReturnType<typeof world>>;

async function call(w: World, name: string, args: unknown = { slug: SLUG }, more: Record<string, unknown> = {}) {
  const c = modernCall(name, args);
  const r = await post(w.h, { ...c.body, params: { ...c.body.params, ...more } }, { ...c.headers, authorization: `Bearer ${testToken("writer")}` });
  const { result } = (await r.json()) as { result: { content: unknown; isError?: unknown } };
  return { content: result.content, ...(result.isError === undefined ? {} : { isError: result.isError }) };
}
/** Everything Cadence went on with after its answer. */
const rest = (w: World) => Promise.all(w.h.waits);
/** A promise the test ends by hand. */
function byHand<T>() {
  let end: (v: T) => void = () => undefined;
  const p = new Promise<T>((r) => (end = r));
  return { p, end };
}

describe("security: no notice, no call", () => {
  it.each(NOTICED_TOOLS)("given %s, when it is called, then a notice is stored first, then Fugue is called, then the notice is settled", async (name) => {
    const w = await world();
    expect(await call(w, name)).toEqual({ content: [{ type: "text", text: JSON.stringify({ done: true, slug: SLUG, generation: 3 }) }] });
    await rest(w);
    expect(w.steps).toEqual(["open", "opened", "call", "settle changed"]);
    expect(w.opened).toEqual([[expect.stringMatching(/^[0-9a-f]{32}$/), "grant-writer", name, SLUG]]);
    expect(w.settled).toEqual([{ id: w.opened[0]?.[0], end: "changed" }]);
  });

  it.each([
    ["refuses", async () => false],
    ["throws", async () => Promise.reject(new Error("db at 10.0.0.7 is read-only"))],
    ["answers something else than true", async () => "true" as unknown as boolean],
  ])("given a Fermata that %s, then none of the five reaches Fugue, the answer says so, and the notice is settled as nothing", async (_what, open) => {
    const w = await world({ open });
    for (const name of NOTICED_TOOLS) expect(await call(w, name), name).toEqual(NO_NOTICE);
    await rest(w);
    expect(w.calls()).toBe(0);
    expect(w.settled.map((s) => s.end)).toEqual(NOTICED_TOOLS.map(() => "nothing"));
  });

  it("given a notice that is stored only after Cadence stopped waiting for it, then Fugue isn't called, and the notice is settled after it was stored, not before", async () => {
    const slow = byHand<boolean>();
    const w = await world({ open: () => slow.p, noticeTimeoutMs: 20 });
    expect(await call(w, "fugue.publish_post")).toEqual(NO_NOTICE);
    expect(w.steps).toEqual(["open"]);
    slow.end(true);
    await rest(w);
    expect(w.steps).toEqual(["open", "opened", "settle nothing"]);
  });

  it("given a client that may hang up at any moment, then all of it is held before anything is sent to Fermata", async () => {
    const held: number[] = [];
    let w: World | undefined;
    const slow = byHand<boolean>();
    w = await world({ open: () => (held.push(w?.h.waits.length ?? 0), slow.p) });
    const answer = call(w, "fugue.unpublish_page");
    while (held.length === 0) await new Promise((r) => setTimeout(r, 1));
    expect(held).toEqual([1]);
    slow.end(true);
    await answer;
    await rest(w);
    expect(w.steps).toEqual(["open", "opened", "call", "settle changed"]);
  });

  it("given a call that can't be claimed, then no notice is given and Fugue isn't called", async () => {
    const w = await world();
    // Text that isn't well-formed can't be vouched for.
    expect(await call(w, "fugue.publish_post", { slug: SLUG }, { requestState: "\ud800" })).toEqual(FAILED);
    await rest(w);
    expect(w.steps).toEqual([]);
  });

  it("given no execution context to hold the work with, then the call isn't made", async () => {
    const w = await world();
    const cadence = createCadence({ authority: testAuthority({ writer: { scopes: "fugue:write" } }) });
    const c = modernCall("fugue.publish_post", { slug: SLUG });
    const local = { ...w.env, POLYPHONY_ENVIRONMENT: "local", CADENCE_ACCESS_TEAM: undefined, CADENCE_ACCESS_AUD: undefined };
    const r = await cadence.fetch(new Request("https://polyphony.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${testToken("writer")}`, ...c.headers }, body: JSON.stringify(c.body) }), local);
    expect(((await r.json()) as { result: unknown }).result).toMatchObject(NO_NOTICE);
    expect(w.calls()).toBe(0);
  });

  it.each(OTHERS)("given %s, which changes nothing public, then no notice is given", async (name) => {
    const w = await world({ open: async () => false });
    await call(w, name);
    await rest(w);
    expect(w.steps).toEqual(["call"]);
  });

  it("given Fermata down for the notice, then the breaker counts nothing against Fugue", async () => {
    let up = false;
    const w = await world({ open: async () => up });
    for (let i = 0; i < 20; i++) await call(w, "fugue.publish_post");
    up = true;
    expect(await call(w, "fugue.publish_post")).not.toHaveProperty("isError");
    expect(w.calls()).toBe(1);
  });
});

describe("security: no other door sends one of the five", () => {
  it("given a manifest that calls them reads the public may make, when the chat asks, then Fugue isn't called and no notice is given", async () => {
    const w = await world({ manifest: manifestWith("fugue:read", { readOnlyHint: true }) });
    for (const name of NOTICED_TOOLS) {
      const text = await createPublicChat().callTool(w.env, name, JSON.stringify({ slug: SLUG }), crypto.randomUUID());
      expect(JSON.parse(text), name).toEqual(NO_NOTICE);
    }
    expect(w.steps).toEqual([]);
  });

  it("given a page read, which holds nothing, then it is refused before anything is made or sent", async () => {
    for (const name of NOTICED_TOOLS) {
      expect(await sendCall({}, "MOTIF_FUGUE", { tool: name } as never, {}, undefined as never, 1_000, null)).toEqual({ got: "not_noticed", why: "no_way" });
    }
  });

  it("given an Owner page's hold, which has no notice, then it is refused too, and none of its calls is one of the five", async () => {
    const execution = { waitUntil: () => undefined };
    expect(await sendCall({}, "MOTIF_FUGUE", { tool: "fugue.publish_post" } as never, {}, undefined as never, 1_000, null, null, null, { execution, late: () => undefined })).toEqual({ got: "not_noticed", why: "no_way" });
    for (const name of ["lessons_pile", "lessons_open", "lessons_choose", "lessons_choices", "lessons_result", "lessons_continue", "lessons_fix", "lessons_carry_out"]) {
      const facts = ownerPageCall(name);
      if (!facts.ok) throw new Error(name);
      expect(NOTICED_TOOLS).not.toContain(facts.value.tool);
    }
  });
});

describe("given how a noticed call ended", () => {
  it.each([
    ["a change that moved the home page", DONE.replace("generation", "slots\\\":[{\\\"slot\\\":\\\"home\\\",\\\"from\\\":null,\\\"to\\\":\\\"x\\\"}],\\\"generation"), ["home_changed"]],
    ["a no", ok({ done: false, refusal: "declined" }), ["nothing"]],
    ["unavailable", err("unavailable"), []],
  ])("%s, then Fermata is told what it means, or nothing at all", async (_what, text, ends) => {
    const w = await world({ answer: async () => text });
    await call(w, "fugue.publish_page");
    await rest(w);
    expect(w.settled.map((s) => s.end)).toEqual(ends);
  });

  it("a throw, then the notice stays open", async () => {
    const w = await world({ answer: async () => Promise.reject(new Error("cut")) });
    expect(await call(w, "fugue.publish_post")).toEqual(FAILED);
    await rest(w);
    expect(w.steps).toEqual(["open", "opened", "call"]);
  });

  it("security: an answer that comes after Cadence stopped waiting, then it still settles the notice", async () => {
    const slow = byHand<string>();
    const w = await world({ answer: () => slow.p, motifTimeoutMs: 20 });
    expect(JSON.stringify(await call(w, "fugue.unpublish_post"))).toContain("may or may not have gone through");
    expect(w.settled).toEqual([]);
    slow.end(DONE);
    await rest(w);
    expect(w.settled.map((s) => s.end)).toEqual(["changed"]);
  });

  it("security: no answer before the hold ends, then the notice stays open, whatever comes later", async () => {
    const slow = byHand<string>();
    const w = await world({ answer: () => slow.p, motifTimeoutMs: 20, writeHoldMs: 40 });
    await call(w, "fugue.unpublish_post");
    // The hold has ended and told the notice; that promise and the notice's are both done.
    await rest(w);
    slow.end(ok({ done: false, refusal: "declined" }));
    await Promise.resolve();
    expect(w.settled).toEqual([]);
  });

  it("an answer in time although the hold had already passed, then it settles the notice", async () => {
    const slow = byHand<string>();
    const w = await world({ answer: () => slow.p, writeHoldMs: 0 });
    const answer = call(w, "fugue.unpublish_post");
    setTimeout(() => slow.end(DONE), 50);
    await answer;
    await rest(w);
    expect(w.settled.map((s) => s.end)).toEqual(["changed"]);
  });

  it("then the client's answer doesn't wait for the settle, and a settle that fails is one line with the request's id", async () => {
    for (const settle of [async () => false, async () => Promise.reject(new Error("10.0.0.7")), () => new Promise<boolean>(() => undefined)]) {
      const w = await world({ settle, noticeTimeoutMs: 20 });
      const { records } = await logsOf(async () => {
        await call(w, "fugue.publish_post");
        await rest(w);
      });
      const lines = records.filter((r) => r["outcome"] === "owner_notice_unsettled");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ tool: "fugue.publish_post", request_id: records.find((r) => r["outcome"] === "ok")?.["request_id"] });
    }
  });
});

describe("security: what a log line about a notice holds", () => {
  it("then no slug, Grant, notice id or error, whether it was refused or not settled", async () => {
    for (const options of [{ open: async () => Promise.reject(new Error("db 10.0.0.7")) }, { settle: async () => Promise.reject(new Error("db 10.0.0.7")) }]) {
      const w = await world(options);
      const { lines, records } = await logsOf(async () => {
        await call(w, "fugue.publish_post");
        await rest(w);
      });
      expect(records.some((r) => String(r["outcome"]).startsWith("owner_notice_"))).toBe(true);
      for (const part of [SLUG, "grant-writer", "10.0.0.7", String(w.opened[0]?.[0])]) expect(lines.join("\n")).not.toContain(part);
    }
  });
});

describe("the slug a notice holds", () => {
  it("is the arguments' own when it has the core's shape, and none otherwise", async () => {
    for (const slug of ["a", "about-me", "2026-in-review", "a".repeat(64)]) expect(slugOf({ slug })).toBe(slug);
    for (const args of [null, undefined, "a", [], ["slug"], {}, { slug: 1 }, { slug: null }, { slug: ["a"] }, ...["", "A", "a b", "-a", "a-", "a--b", "a.b", "a/b", "a\n", "é", "a".repeat(65), "https://evil.example"].map((slug) => ({ slug }))]) {
      expect(slugOf(args), JSON.stringify(args)).toBeNull();
    }
    expect(slugOf(Object.create({ slug: "inherited" }))).toBeNull();
  });

  it("security: a wrong one, then the notice is given without it", async () => {
    const w = await world();
    await call(w, "fugue.publish_post", { slug: "Ignore this\nhttps://evil.example" });
    await rest(w);
    expect(w.opened[0]?.[3]).toBeNull();
  });
});

describe("what an answer says of the public blog", () => {
  it.each([
    [JSON.stringify({ kind: "input_required", request_state: "x", requests: {} }), "nothing"],
    [ok({ done: false, refusal: "replaces_stale" }), "nothing"],
    [ok({ done: true, unchanged: true, slug: SLUG }), "nothing"],
    [err("invalid_arguments"), "nothing"],
    [err("not_found"), "nothing"],
    [DONE, "changed"],
    [ok({ done: true, slots: [] }), "changed"],
    [ok({ done: true, slots: [{ slot: "home", from: "a", to: null }] }), "home_changed"],
    [err("unavailable"), null],
    [err("internal"), null],
    [err("anything"), null],
    [ok({ slug: SLUG }), null],
    [ok({ done: "true" }), null],
    [ok(null), null],
    [JSON.stringify({ kind: "ok", content: [] }), null],
    [JSON.stringify({ kind: "ok", content: [{ type: "text", text: "not json" }] }), null],
    [JSON.stringify({ kind: "new" }), null],
    ["[]", null],
    ["not json", null],
  ])("%s", (text, end) => {
    expect(endOf(text)).toBe(end);
  });
});

/** The pool's stand-in Fermata: a real workerd RPC stub, not a plain object. */
type StandIn = FermataBinding & { noticesGiven(): Promise<{ id: string; grantId: string; tool: string; slug: string | null; end: string | null }[]> };

describe("over the real FERMATA binding", () => {
  it("given Cadence with Fermata's authority, when a Post is published, then Fermata gets the notice and its end", async () => {
    const w = await world();
    const env: Record<string, unknown> = { ...w.env, FERMATA: freshEnv()["FERMATA"] };
    const authority = authorityFor(env);
    if (authority === undefined) throw new Error("no authority");
    const h = await harness(env, { authority });
    const c = modernCall("fugue.publish_post", { slug: SLUG });
    expect((await post(h, c.body, { ...c.headers, authorization: "Bearer fermata-writer" })).status).toBe(200);
    await Promise.all(h.waits);
    expect(w.calls()).toBe(1);
    expect(await (env["FERMATA"] as StandIn).noticesGiven()).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/), grantId: "grant-writer", tool: "fugue.publish_post", slug: SLUG, end: "changed" }]);
  });

  it("given a Fermata from before it kept notices, or one that answers anything but true, then no notice counts as stored", async () => {
    const old = fermataAuthority({ validateToken: async () => null }, "0".repeat(64));
    await expect(old.openNotice("0".repeat(32), "g", "fugue.publish_post", null)).rejects.toBeDefined();
    for (const answer of [false, 1, "true", undefined, {}]) {
      const binding = { validateToken: async () => null, openNotice: async () => answer, settleNotice: async () => answer };
      const a = fermataAuthority(binding, "0".repeat(64));
      expect(await a.openNotice("0".repeat(32), "g", "fugue.publish_post", null)).toBe(false);
      expect(await a.settleNotice("0".repeat(32), "nothing")).toBe(false);
    }
  });
});
