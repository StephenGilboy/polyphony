// CAD-0011 PR 3: readSource, how Overture gets the Page it then composes. A
// page source is never a Panel (D-393), so it has a method of its own, with
// the page read's rules: the public Viewer, one deadline, the page's own
// limit, and Lockdown and the Motif's state from this request, also when
// Overture's Copy of the Page is fresh.
import { copyKey, createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { createExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReadAnswer } from "../src/domain/page_read.ts";
import { PublicChat } from "../src/index.ts";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { harness, logsOf, modernCall, post as mcpPost } from "./helpers.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { type Step, answered, disable, manifestOf, probe, resetClock } from "./registry/states.ts";
import { MANIFESTS, ONLINE, RID, SECRET, SLUG, type World, after, askByHand, err, ok, page, panel, readText, world } from "./page_read_world.ts";

afterEach(resetClock);

const WITH_PAGE = { ...MANIFESTS, MOTIF_FUGUE: answered(manifestOf("fugue", ["fugue.latest", "fugue.page", "fugue.read"])) };
const ON: readonly Step[] = [probe(WITH_PAGE), probe(WITH_PAGE), probe(WITH_PAGE)];
const FOUND = { about: "a", licence: {}, source: "s", body: { blocks: [], slug: SLUG, title: SECRET, panels: { place: "path", blocks: [] } } };
const ARGS = JSON.stringify({ slug: SLUG });
const KEY = (() => {
  const k = copyKey("fugue.page", { slug: SLUG }, "public");
  if (!k.ok || k.value === null) throw new Error("copyKey");
  return k.value;
})();

/** A world whose Fugue offers fugue.page and answers it with FOUND. */
async function pages(overrides: Record<string, unknown> = {}, ...steps: Step[]) {
  const w = await world(overrides, ...(steps.length > 0 ? steps : ON));
  w.fugue.answer = () => ok(FOUND);
  return w;
}
async function sourceText(w: World, kind: unknown = "fugue.page", args: unknown = ARGS, deadlineMs: unknown = 1_000, fresh: unknown = []): Promise<string> {
  return new TextDecoder().decode(await createPublicChat().readSource(w.env, w.ctx, kind as string, args as string, deadlineMs as number, fresh as string[], RID));
}
const source = async (...a: Parameters<typeof sourceText>) => JSON.parse(await sourceText(...a)) as SourceReadAnswer & { code?: string; state?: string };
const NOT_FOUND = '{"lockdown":"off","plan":"not_found"}';

describe("given a Page Fugue has published", () => {
  it("when its source is read, then its answer, Copy key and Fugue's state come back, under the page's claims", async () => {
    const w = await pages();
    expect(await source(w)).toEqual({ lockdown: "off", state: "Online", key: KEY, read: { type: "answered", items: 1 }, code: "ok", value: FOUND });
    expect(w.fugue.calls.map((c) => [c.tool, JSON.parse(c.args)])).toEqual([["fugue.page", { slug: SLUG }]]);
    const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
    if (!keys.ok) throw new Error("keys");
    const v = await verifyClaims(w.fugue.calls[0]?.signed ?? "", keys.value, "fugue", Math.floor(Date.now() / 1000));
    expect(v.ok && v.value.claims).toMatchObject({ subject: "chat", grant: "page", scopes: ["fugue:read"], request: RID });
  });

  it("when the Slot home is read, then the arguments reach Fugue as they were written", async () => {
    const w = await pages();
    await source(w, "fugue.page", '{"slot":"home"}');
    expect(w.fugue.calls.map((c) => JSON.parse(c.args))).toEqual([{ slot: "home" }]);
  });

  it("when Fugue has no such Page, then the read is refused, so its Copy goes", async () => {
    const w = await pages();
    w.fugue.answer = () => ok({ ...FOUND, body: { message: "Nothing is published here." } });
    expect(await source(w)).toEqual({ lockdown: "off", state: "Online", key: KEY, read: { type: "refused" }, code: "not_found" });
  });

  it("when Fugue is slow, then it is failed by the deadline", async () => {
    const w = await pages();
    w.fugue.answer = () => after(1_500, ok(FOUND));
    const { got, tookMs } = await askByHand([w.fugue], () => source(w, "fugue.page", ARGS, 150));
    expect(got.code).toBe("deadline");
    expect(tookMs).toBeLessThanOrEqual(150);
  });

  it("when Fugue doesn't offer fugue.page yet, then it is refused, uncontacted", async () => {
    const w = await world({}, ...ONLINE);
    expect((await source(w)).code).toBe("not_offered");
    expect(w.fugue.calls).toEqual([]);
  });
});

describe("security: a fresh Copy of a Page still gets this request's state (D-384)", () => {
  const down = { ...WITH_PAGE, MOTIF_FUGUE: "TransportFailed" as const };
  it.each<[string, Step[]]>([
    ["Online", [...ON]],
    ["Offline", [...ON, probe(down), probe(down), probe(down)]],
    ["Disabled", [...ON, disable("fugue")]],
  ])("given Fugue %s and a fresh Copy, then the answer says so, nothing is counted and no Motif is contacted", async (state, steps) => {
    const counted: string[] = [];
    const w = await pages({ PAGE_LIMIT: { limit: async (o: { key: string }) => (counted.push(o.key), { success: true }) } }, ...steps);
    expect(await source(w, "fugue.page", ARGS, 1_000, [KEY])).toEqual({ lockdown: "off", state, key: KEY, read: { type: "not_read" }, code: "fresh_copy" });
    expect([w.calls(), counted]).toEqual([0, []]);
  });

  it("given Fugue Disabled and no Copy, then the read is failed, uncontacted", async () => {
    const w = await pages({}, ...ON, disable("fugue"));
    expect(await source(w)).toEqual({ lockdown: "off", state: "Disabled", key: KEY, read: { type: "failed" }, code: "motif_unavailable" });
    expect(w.calls()).toBe(0);
  });

  it.each(["on", "unknown"])("given Lockdown is %s, then only that comes back, fresh Copy or not", async (lockdown) => {
    const w = await pages({ FERMATA: { lockdownState: async () => lockdown } });
    expect(await source(w)).toEqual({ lockdown });
    expect(await source(w, "fugue.page", ARGS, 1_000, [KEY])).toEqual({ lockdown });
    expect(w.calls()).toBe(0);
  });
});

describe("security: what isn't a source gives one answer", () => {
  it.each<[string, string, string]>([
    ["a Panel kind", "fugue.read", ARGS],
    ["a site kind", "site.chat", "{}"],
    ["an Owner Tool", "fugue.publish_page", ARGS],
    ["another Motif's Tool", "vault.open", "{}"],
    ["a look-alike", "Fugue.page", ARGS],
    ["an argument out of bounds", "fugue.page", '{"slug":"../drafts"}'],
    ["an extra argument", "fugue.page", '{"slug":"a","draft":true}'],
    ["a repeated argument", "fugue.page", '{"slug":"a","slug":"b"}'],
    ["text that isn't JSON", "fugue.page", "{"],
    ["text over the limit", "fugue.page", `{"slug":"${"a".repeat(70_000)}"}`],
    ["ill-formed text", "fugue.page", "\ud800"],
  ])("given %s, then the answer is byte-identical to an unknown kind's, and no Motif is contacted", async (_, kind, args) => {
    const w = await pages();
    expect(await sourceText(w, kind, args)).toBe(NOT_FOUND);
    expect(await sourceText(w, "nothing.here", "{}", 1_000, [KEY])).toBe(NOT_FOUND);
    expect(w.calls()).toBe(0);
  });

  it("given Fugue isn't bound, or isn't in the registry, then a Page's source is the same not found", async () => {
    const unbound = await pages();
    unbound.env.MOTIF_FUGUE = undefined;
    expect(await sourceText(unbound)).toBe(NOT_FOUND);
    const unprobed = await pages({}, probe({ MOTIF_TONIC: MANIFESTS.MOTIF_TONIC }));
    expect(await sourceText(unprobed, "fugue.page", ARGS, 1_000, [KEY])).toBe(NOT_FOUND);
    expect(unbound.calls() + unprobed.calls()).toBe(0);
  });

  it("given a source as a Panel Block, then readPage still leaves it out", async () => {
    const w = await pages();
    expect(await readText(w, page(panel("fugue.page", { slug: SLUG })))).toBe(await readText(w, page()));
    expect(w.calls()).toBe(0);
  });

  it.each<[string, unknown[]]>([
    ["a kind that isn't text", [7]],
    ["arguments that aren't text", ["fugue.page", { slug: SLUG }]],
    ["no deadline", ["fugue.page", ARGS, 0]],
    ["keys that aren't a list", ["fugue.page", ARGS, 1_000, KEY]],
  ])("given %s, then it is a bad request", async (_, args) => {
    const w = await pages();
    expect(await source(w, ...(args as []))).toEqual({ problem: "bad_request" });
    expect([w.calls(), w.reg.reads.count]).toEqual([0, 0]);
  });
});

describe("security: the source read shares the page's limit, breaker rule and logs", () => {
  it("given the page's limit is used up, then the read is failed and the state still comes back", async () => {
    const keys: string[] = [];
    const w = await pages({ PAGE_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: false }) } });
    expect(await source(w)).toEqual({ lockdown: "off", state: "Online", key: KEY, read: { type: "failed" }, code: "limited" });
    expect([keys, w.calls()]).toEqual([["page:path"], 0]);
  });

  it("given made-up slugs have used up their count, then the home Page is still read", async () => {
    const keys: string[] = [];
    const w = await pages({ PAGE_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: o.key !== "page:path" }) } });
    expect((await source(w, "fugue.page", JSON.stringify({ slug: "made-up" }))).code).toBe("limited");
    expect((await source(w, "fugue.page", JSON.stringify({ slot: "home" }))).code).toBe("ok");
    expect(keys).toEqual(["page:path", "page:home"]);
  });

  it("given a Fugue slower than the deadline, then no breaker opens; given it throws, then one is recorded each time", async () => {
    const w = await pages();
    const h = await harness(w.env, { motifTimeoutMs: 100 });
    const mcp = async () => {
      const c = modernCall("fugue.latest");
      return (await mcpPost(h, c.body, { ...c.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.fugue" })).text();
    };
    w.fugue.answer = () => after(300, ok(FOUND));
    for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after * 2; i++) await source(w, "fugue.page", ARGS, 30);
    w.fugue.answer = () => ok(FOUND);
    expect(await mcp()).not.toContain("temporarily unavailable");
    w.fugue.answer = async () => Promise.reject(new Error(SECRET));
    for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after; i++) expect((await source(w)).code).toBe("transport");
    expect(await mcp()).toContain("temporarily unavailable");
  });

  it("logs one line for the read's request and one for the read, with no slug, key or Page text", async () => {
    const w = await pages();
    w.fugue.answer = () => err("internal", SECRET);
    const { records, lines } = await logsOf(() => source(w));
    expect(records.filter((r) => String(r.reason).startsWith("page")).map((r) => [r.request_id, r.outcome, r.tool ?? null, r.reason])).toEqual([
      [RID, "tool_error", "fugue.page", "page:read:motif_error"],
      [RID, "ok", null, "page:source-read"],
    ]);
    for (const text of [SECRET, SLUG, KEY]) expect(lines.join("\n")).not.toContain(text);
  });

  it("logs a source it can't find as an ordinary not found, without its kind or arguments", async () => {
    const w = await pages();
    const { records, lines } = await logsOf(() => source(w, "nothing.here", ARGS));
    expect(records.filter((r) => String(r.reason).startsWith("page")).map((r) => [r.outcome, r.reason])).toEqual([["ok", "page:source-read:not_found"]]);
    for (const text of ["nothing.here", SLUG]) expect(lines.join("\n")).not.toContain(text);
  });

  it("is on PublicChat's entrypoint, answering bytes", async () => {
    const w = await pages();
    const answer: unknown = await new PublicChat(createExecutionContext(), w.env as never).readSource("fugue.page", ARGS, 1_000, [], RID);
    expect(answer).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(new TextDecoder().decode(answer as Uint8Array))).toMatchObject({ code: "ok" });
  });
});
