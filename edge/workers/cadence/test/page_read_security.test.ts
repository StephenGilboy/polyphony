// CAD-0011 PR 1, security: what a Page, a Motif or a stopped site can make
// the page read do. Boundaries B25 (composed pages), B3 (Motifs) and B5.
import { env as workerEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { snapshotFor } from "../src/shell/registry/snapshot.ts";
import { GOOD_FORM } from "./elicitation/form_motif.ts";
import { harness, logsOf, modernCall, post as mcpPost } from "./helpers.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { FRESH_MS, MAX_AGE_MS, advance, answered, manifestOf, probe, resetClock } from "./registry/states.ts";
import { GOOD, LATEST, MANIFESTS, PROFILE, RID, SECRET, SLUG, type World, after, ends, err, ok, own, page, panel, post, read, readText, world } from "./page_read_world.ts";

afterEach(resetClock);

const ALL = { authorization: "Bearer polyphony-testkit-synthetic-claims.all" };
const FUGUE = { authorization: "Bearer polyphony-testkit-synthetic-claims.fugue" };
const GOT_UNAVAILABLE = "This tool is temporarily unavailable.";

/** An /mcp call's answer body as text. */
async function mcp(h: Awaited<ReturnType<typeof harness>>, tool: string, headers: Record<string, string>, args: unknown = {}): Promise<string> {
  const c = modernCall(tool, args);
  return (await mcpPost(h, c.body, { ...c.headers, ...headers })).text();
}
const mcpOver = (w: World) => harness(w.env, { motifTimeoutMs: 100 });

describe("security: a Panel outside the list leaves no trace", () => {
  it.each<[string, unknown]>([
    ["a kind nobody listed", panel("vault.open")],
    ["a write Tool", panel("fugue.respond", { slug: "a", text: "hi" })],
    ["an Owner Tool", panel("fugue.publish_post", { slug: "a" })],
    ["a page source", panel("fugue.page", { slug: "a" })],
    ["a look-alike kind", panel("Fugue.latest")],
    ["a kind with a Cyrillic letter", panel("fugue.l\u0430test")],
    ["an argument the kind lacks", panel("fugue.latest", { limit: 5 })],
    ["an argument past its bound", post("a".repeat(65))],
    ["an argument outside its charset", post("../drafts")],
    ["an argument of the wrong type", panel("fugue.read", { slug: 7 })],
  ])("given %s, then no Motif is contacted for it and the answer is byte-identical to the page without it", async (_, bad) => {
    const w = await world();
    const without = await readText(w, page(own, PROFILE, LATEST));
    const before = w.fugue.calls.length;
    expect(await readText(w, page(bad, own, bad, PROFILE, LATEST, bad))).toBe(without);
    expect(w.fugue.calls.slice(before).map((c) => c.tool)).toEqual(["fugue.latest"]);
  });

  it("given a Motif no binding has, then its Panel leaves no trace and its Motif isn't named", async () => {
    const w = await world();
    w.env.MOTIF_FUGUE = undefined;
    const text = await readText(w, page(PROFILE, LATEST));
    expect(text).toBe(await readText(w, page(PROFILE)));
    expect(text).not.toContain("fugue");
  });

  it("given a read Tool its Motif moved to a Private Scope, then it is refused, uncontacted", async () => {
    const moved = JSON.stringify({ ...(JSON.parse(manifestOf("fugue", ["fugue.latest"])) as object) }).replace('"fugue:read"', '"fugue:read_private"');
    const w = await world({}, probe({ ...MANIFESTS, MOTIF_FUGUE: answered(moved) }));
    expect(ends(await read(w, page(LATEST)))).toEqual(["refused:not_offered"]);
    expect(w.fugue.calls).toEqual([]);
  });
});

describe("security: a Page can't multiply reads", () => {
  it("given the same read many times, then it is made once and every Panel gets it", async () => {
    const w = await world();
    const a = await read(w, page(...Array<unknown>(20).fill(LATEST), PROFILE));
    expect(ends(a)).toEqual(Array(21).fill("answered:ok"));
    expect([w.fugue.calls.length, w.tonic.calls.length]).toEqual([1, 1]);
  });

  it("given more reads than the ceiling, then the first eight in the Page's order are made and the rest are failed, uncontacted", async () => {
    const w = await world();
    const slugs = Array.from({ length: 12 }, (_, i) => `s${i}`);
    // A repeat of an allowed read past the ceiling is still that one read.
    const a = await read(w, page(...slugs.map(post), post("s0")));
    expect(ends(a)).toEqual([...Array<string>(8).fill("answered:ok"), ...Array<string>(4).fill("failed:over_ceiling"), "answered:ok"]);
    expect(w.fugue.calls.map((c) => (JSON.parse(c.args) as { slug: string }).slug)).toEqual(slugs.slice(0, 8));
  });
});

describe("security: bad requests and a Cadence that can't serve", () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "200", null, undefined, {}])("given the deadline %j, then it is a bad request and nothing is contacted", async (ms) => {
    const w = await world();
    // The core itself: read()'s own default would replace undefined.
    const answer = await createPublicChat().readPage(w.env, w.ctx, page(PROFILE), ms as number, [], RID);
    expect(JSON.parse(new TextDecoder().decode(answer))).toEqual({ problem: "bad_request" });
    expect([w.calls(), w.reg.reads.count]).toEqual([0, 0]);
  });

  it.each<[string, unknown]>([
    ["not JSON", "{"],
    ["not a Page", "[]"],
    ["an unknown member", '{"place":"path","blocks":[],"tier":"owner"}'],
    ["a repeated key", '{"place":"path","place":"home","blocks":[]}'],
    ["too many Blocks", page(...Array<unknown>(1_000).fill(own))],
    ["too many bytes", page(panel("x".repeat(70_000)))],
  ])("given Blocks that are %s, then it is a bad request and no Motif is contacted", async (_, blocks) => {
    const w = await world();
    expect(await read(w, blocks as string)).toEqual({ lockdown: "off", problem: "bad_request" });
    expect(w.calls()).toBe(0);
  });

  it("given Blocks that aren't text, then it is a bad request", async () => {
    const w = await world();
    expect(await read(w, { place: "path", blocks: [] } as unknown as string)).toEqual({ problem: "bad_request" });
  });

  it.each<[string, Record<string, unknown>, unknown]>([
    ["an unknown environment", { POLYPHONY_ENVIRONMENT: "prod" }, { problem: "unavailable" }],
    ["no issuer", { CADENCE_ISSUER: undefined }, { problem: "unavailable" }],
    ["no signing key", { CADENCE_SIGNING_KEY: undefined }, { problem: "unavailable" }],
    ["no Health policy", { CADENCE_HEALTH_POLICY: undefined }, { lockdown: "off", problem: "unavailable" }],
  ])("given %s, then the page read is unavailable and no Motif is contacted", async (_, overrides, want) => {
    const w = await world(overrides);
    expect(await read(w, page(PROFILE))).toEqual(want);
    expect(w.calls()).toBe(0);
  });

  it("given a signing key the verifying keys don't hold, then the plan and states come back and every read is failed", async () => {
    const jwk = JSON.parse(workerEnv["CADENCE_SIGNING_KEY"] as string) as Record<string, string>;
    const w = await world({ CADENCE_SIGNING_KEY: JSON.stringify({ ...jwk, kid: "another-key" }) });
    const a = await read(w, page(PROFILE, LATEST));
    expect(ends(a)).toEqual(["failed:unavailable", "failed:unavailable"]);
    expect(a.motifs).toEqual({ tonic: "Online", fugue: "Online" });
    expect(w.calls()).toBe(0);
  });

  it("given no registry was ever read, then it is unavailable with no Motif states", async () => {
    const w = await world();
    w.reg.breakWith("throw");
    expect(await read(w, page(PROFILE))).toEqual({ lockdown: "off", problem: "unavailable" });
    expect(w.calls()).toBe(0);
  });

  it("given a copy past its maximum age, then it is unavailable too", async () => {
    const w = await world();
    await read(w, page(PROFILE));
    w.reg.breakWith("throw");
    advance(MAX_AGE_MS + 1_000);
    expect(await read(w, page(PROFILE))).toEqual({ lockdown: "off", problem: "unavailable" });
    expect(w.tonic.calls).toHaveLength(1);
  });
});

describe("security: Lockdown, or no clear answer from Fermata (D-37, D-360)", () => {
  const fermata = (answer: () => Promise<unknown>) => ({ FERMATA: { lockdownState: answer } });
  it.each<[string, Record<string, unknown>, string]>([
    ["on", fermata(async () => "on"), "on"],
    ["unknown", fermata(async () => "unknown"), "unknown"],
    ["an odd answer", fermata(async () => ({ state: "off" })), "unknown"],
    ["OFF", fermata(async () => "OFF"), "unknown"],
    ["a throw", fermata(async () => Promise.reject(new Error("down"))), "unknown"],
    ["no answer in time", fermata(() => after(1_500, "off")), "unknown"],
    ["no binding", { FERMATA: undefined }, "unknown"],
  ])("given Fermata answers %s, then the answer is Lockdown alone, by the deadline, and no Motif or limit is asked", async (_, overrides, lockdown) => {
    const counted: string[] = [];
    const w = await world({ ...overrides, PAGE_LIMIT: { limit: async (o: { key: string }) => (counted.push(o.key), { success: true }) } });
    const started = Date.now();
    expect(await read(w, page(PROFILE, LATEST), 200)).toEqual({ lockdown });
    expect(Date.now() - started).toBeLessThan(700);
    expect([w.calls(), counted.length]).toEqual([0, 0]);
  });
});

describe("security: the pages' own limit (D-394, FU-852)", () => {
  /** A limiter that is used up for `full` only, recording every key. */
  function limiter(full: string) {
    const keys: string[] = [];
    return { keys, PAGE_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success: o.key !== full }) } };
  }

  it("given it is used up, then the reads are failed, the plan, states and Lockdown still come back, and neither the chat nor /mcp is limited", async () => {
    const l = limiter("page:path");
    const w = await world({ PAGE_LIMIT: l.PAGE_LIMIT });
    const { result: a, lines } = await logsOf(() => read(w, page(own, PROFILE, LATEST)));
    expect(ends(a)).toEqual(["failed:limited", "failed:limited"]);
    expect(lines.map((l) => JSON.parse(l) as { outcome: string; reason: string }).map((l) => [l.outcome, l.reason])).toEqual([["limited", "page:page-read:page_limit"]]);
    expect([a.lockdown, a.plan?.type, a.motifs]).toEqual(["off", "page", { tonic: "Online", fugue: "Online" }]);
    expect(w.calls()).toBe(0);
    // One count for the page, not one per read.
    expect(l.keys).toEqual(["page:path"]);
    expect(await createPublicChat().callTool(w.env, "echo.say", "{}", RID)).toContain("called");
    expect(await mcp(await mcpOver(w), "echo.say", ALL)).toContain("called");
  });

  it("given every Grant's limit is used up, then a page is still read, and that limit isn't asked", async () => {
    const asked: string[] = [];
    const w = await world({ GRANT_LIMIT: { limit: async (o: { key: string }) => (asked.push(o.key), { success: false }) } });
    expect(ends(await read(w, page(PROFILE)))).toEqual(["answered:ok"]);
    expect(asked).toEqual([]);
  });

  it("given the count of every other page is used up, then the home page's Panels are still read, on a count of their own", async () => {
    const l = limiter("page:path");
    const w = await world({ PAGE_LIMIT: l.PAGE_LIMIT });
    expect(ends(await read(w, page(PROFILE)))).toEqual(["failed:limited"]);
    expect(ends(await read(w, JSON.stringify({ place: "home", blocks: [PROFILE] })))).toEqual(["answered:ok"]);
    expect(l.keys).toEqual(["page:path", "page:home"]);
  });

  it.each<[string, unknown, string]>([
    ["missing", undefined, "failed:unavailable"],
    ["throwing", { limit: async () => Promise.reject(new Error("down")) }, "failed:unavailable"],
    ["odd", { limit: async () => ({ success: "yes" }) }, "failed:unavailable"],
    ["silent", { limit: () => after(1_500, "") }, "failed:deadline"],
  ])("given the limiter is %s, then the reads are failed and no Motif is contacted", async (_, PAGE_LIMIT, want) => {
    const w = await world({ PAGE_LIMIT });
    expect(ends(await read(w, page(PROFILE), 200))).toEqual([want]);
    expect(w.calls()).toBe(0);
  });
});

describe("security: a read is only made when it can be", () => {
  it("given the page's time ran out while its limit was asked, then the reads are failed and no Motif is contacted", async () => {
    const w = await world({ PAGE_LIMIT: { limit: async () => (advance(1_000), { success: true }) } });
    expect(ends(await read(w, page(PROFILE, LATEST), 500))).toEqual(["failed:deadline", "failed:deadline"]);
    expect(w.calls()).toBe(0);
  });

  it("given a Motif whose manifest was never accepted, then its Panel is failed, not refused, so no Copy is deleted", async () => {
    const w = await world({}, probe({ ...MANIFESTS, MOTIF_FUGUE: "TransportFailed" }));
    expect(ends(await read(w, page(LATEST, PROFILE)))).toEqual(["failed:unrouted", "answered:ok"]);
    expect(w.fugue.calls).toEqual([]);
  });
});

describe("security: a hostile Motif answer", () => {
  it.each<[string, () => Promise<string>, string]>([
    ["throws with internal detail", async () => Promise.reject(new Error(SECRET)), "failed:transport"],
    ["answers markup", async () => `<script>${SECRET}</script>`, "failed:internal"],
    ["answers an error with detail", async () => err("internal"), "failed:motif_error"],
    ["answers a value of another shape", async () => ok({ profile: SECRET, html: SECRET }), "failed:unknown_member"],
  ])("given a Motif that %s, then only a code comes back and its text is in no log line", async (_, answer, want) => {
    const w = await world();
    w.tonic.answer = answer;
    const { result, lines } = await logsOf(() => readText(w, page(PROFILE)));
    expect(ends(JSON.parse(result))).toEqual([want]);
    expect(result).not.toContain(SECRET);
    expect(lines.join("\n")).not.toContain(SECRET);
  });
});

describe("security: a Motif that asks a form of a page read (CAD-0012)", () => {
  it("given a form as its answer, then the Panel is failed, none of its text is answered or logged, and the Motif was offered no client", async () => {
    const w = await world();
    w.tonic.answer = () => GOOD_FORM;
    const { result, lines } = await logsOf(() => readText(w, page(PROFILE)));
    expect(ends(JSON.parse(result))[0]).toMatch(/^failed:/);
    expect(w.tonic.calls.map((c) => c.rest)).toEqual([[null, null, null]]);
    for (const text of ["state-marker", "form-marker"]) expect([result, ...lines].join("\n")).not.toContain(text);
  });
});

describe("security: a fault of Cadence's own during one read", () => {
  it("given one read whose call can't be made, then only that Panel is failed and the other still answers", async () => {
    let armed = false;
    const w = await world({ PAGE_LIMIT: { limit: async () => ((armed = true), { success: true }) } });
    const tonic = w.env["MOTIF_TONIC"];
    Object.defineProperty(w.env, "MOTIF_TONIC", {
      enumerable: true,
      get: () => {
        if (armed) throw new Error("binding-fault-51c8");
        return tonic;
      },
    });
    const result = await readText(w, page(PROFILE, LATEST));
    expect(ends(JSON.parse(result))).toEqual(["failed:internal", "answered:ok"]);
    expect(result).not.toContain("binding-fault-51c8");
  });

  it("given claims that can't be signed, then the reads are failed, and no Motif is contacted or counted on the breaker", async () => {
    const w = await world();
    // Importing the key signs once to check it, so the key is made ready first.
    await read(w, page(LATEST));
    const contacted = w.fugue.calls.length;
    const sign = vi.spyOn(crypto.subtle, "sign").mockRejectedValue(new Error(SECRET));
    try {
      for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after * 2; i++) expect(ends(await read(w, page(LATEST)))).toEqual(["failed:internal"]);
      expect(sign).toHaveBeenCalled();
    } finally {
      sign.mockRestore();
    }
    expect(w.fugue.calls.length).toBe(contacted);
    expect(ends(await read(w, page(LATEST)))).toEqual(["answered:ok"]);
  });
});

describe("security: the page read and the breaker /mcp shares (D-60, D-394)", () => {
  const OPEN_AFTER = TEST_HEALTH_POLICY.isolate_open_after;
  const COOL_DOWN_MS = TEST_HEALTH_POLICY.isolate_cool_down_secs * 1_000;
  const throws = async (): Promise<string> => Promise.reject(new Error(SECRET));
  const latest = (w: World) => async (h?: Awaited<ReturnType<typeof harness>>) => mcp(h ?? (await mcpOver(w)), "fugue.latest", FUGUE);

  it("given a Motif slower than the page's deadline, when many pages are read, then no breaker opens and /mcp still calls it", async () => {
    const w = await world();
    w.fugue.answer = () => after(300, ok(GOOD["fugue.latest"]));
    for (let i = 0; i < OPEN_AFTER * 2; i++) expect(ends(await read(w, page(LATEST, post("a")), 30))).toEqual(["failed:deadline", "failed:deadline"]);
    w.fugue.answer = () => ok(GOOD["fugue.latest"]);
    expect(await latest(w)()).not.toContain(GOT_UNAVAILABLE);
    expect(w.fugue.calls.at(-1)?.tool).toBe("fugue.latest");
  });

  it("given a Motif that throws Cadence's own timeout message, then it counts as a thrown call, not a timeout", async () => {
    const w = await world();
    w.fugue.answer = async () => Promise.reject(new Error("motif call timed out"));
    for (let i = 0; i < OPEN_AFTER; i++) expect(ends(await read(w, page(LATEST)))).toEqual(["failed:transport"]);
    expect(await latest(w)()).toContain(GOT_UNAVAILABLE);
  });

  it("given one page whose reads of one Motif all throw, then the breaker counts one failure; enough pages open it", async () => {
    const w = await world();
    w.fugue.answer = throws;
    const many = page(LATEST, ...["a", "b", "c", "d", "e"].map(post));
    expect(new Set(ends(await read(w, many)))).toEqual(new Set(["failed:transport"]));
    w.fugue.answer = () => after(300, ok(GOOD["fugue.latest"]));
    // Still closed after one page: the next page reaches the Motif.
    expect(new Set(ends(await read(w, page(LATEST), 30)))).toEqual(new Set(["failed:deadline"]));
    w.fugue.answer = throws;
    for (let i = 1; i < OPEN_AFTER; i++) await read(w, many);
    const before = w.fugue.calls.length;
    expect(await latest(w)()).toContain(GOT_UNAVAILABLE);
    expect(ends(await read(w, page(LATEST, PROFILE)))).toEqual(["failed:motif_unavailable", "answered:ok"]);
    expect(w.fugue.calls.length).toBe(before);
  });

  it("given one read that throws beside one that is answered, in either order, then the page counts as an answer", async () => {
    const w = await world();
    w.fugue.answer = (tool) => (tool === "fugue.latest" ? throws() : ok(GOOD[tool]));
    for (let i = 0; i < OPEN_AFTER * 2; i++) expect(ends(await read(w, page(LATEST, post("a"))))).toEqual(["failed:transport", "answered:ok"]);
    for (let i = 0; i < OPEN_AFTER * 2; i++) expect(ends(await read(w, page(post("a"), LATEST)))).toEqual(["answered:ok", "failed:transport"]);
  });

  it("given a breaker past its cool-down, then a page's timeout neither closes nor reopens it", async () => {
    const w = await world();
    const h = await mcpOver(w);
    w.fugue.answer = throws;
    for (let i = 0; i < OPEN_AFTER; i++) await latest(w)(h);
    expect(await latest(w)(h)).toContain(GOT_UNAVAILABLE);
    advance(COOL_DOWN_MS);
    w.fugue.answer = () => after(300, ok(GOOD["fugue.latest"]));
    expect(ends(await read(w, page(LATEST), 30))).toEqual(["failed:deadline"]);
    // Not reopened: the next /mcp call is let through. Not closed: its one failure reopens it at once.
    w.fugue.answer = throws;
    const before = w.fugue.calls.length;
    expect(await latest(w)(h)).not.toContain(GOT_UNAVAILABLE);
    expect(w.fugue.calls.length).toBe(before + 1);
    expect(await latest(w)(h)).toContain(GOT_UNAVAILABLE);
  });

  it("given a Tool error or an answer the Panel refuses, then nothing is counted as a failure", async () => {
    const w = await world();
    w.fugue.answer = () => err("internal");
    for (let i = 0; i < OPEN_AFTER * 2; i++) expect(ends(await read(w, page(LATEST)))).toEqual(["failed:motif_error"]);
  });
});

describe("security: the page never harms the registry read /mcp shares", () => {
  /** A world whose registry answers only when the test says so. */
  async function gated() {
    const w = await world();
    let open = (): void => {};
    const opened = new Promise<void>((r) => (open = r));
    const reads = { count: 0 };
    w.env.REGISTRY = {
      getByName: () => ({
        snapshot: async () => {
          reads.count += 1;
          await opened;
          return w.reg.stub.snapshot();
        },
      }),
    };
    return { ...w, reads, open };
  }

  it("given a page that started a slow read and ended, when an MCP call joins it, then it gets that read's snapshot and no second read is made", async () => {
    const w = await gated();
    expect(await read(w, page(PROFILE), 40)).toEqual({ lockdown: "off", problem: "unavailable" });
    expect(w.waits).toHaveLength(1);
    const h = await harness(w.env);
    const call = mcp(h, "echo.say", ALL);
    await after(20, "");
    w.open();
    expect(await call).toContain("called");
    expect(w.reads.count).toBe(1);
    await Promise.all(w.waits);
  });

  it("given pages that each give up before the read does, then none abandons it and an MCP call still gets it", async () => {
    const w = await gated();
    for (let i = 0; i < 3; i++) expect(await read(w, page(PROFILE), 30)).toEqual({ lockdown: "off", problem: "unavailable" });
    const call = mcp(await harness(w.env), "echo.say", ALL);
    await after(20, "");
    w.open();
    expect(await call).toContain("called");
    expect([w.reads.count, w.waits.length]).toEqual([1, 1]);
  });

  it("given the snapshot fails outright under Lockdown, then the answer is still Lockdown", async () => {
    const w = await gated();
    w.env.FERMATA = { lockdownState: async () => "on" };
    const ctx = {
      waitUntil: () => {
        throw new Error(SECRET);
      },
    };
    expect(await read({ env: w.env, ctx }, page(PROFILE))).toEqual({ lockdown: "on" });
    w.open();
  });

  it("given a read another request started, when a page joins it, then the page hands nothing over and that request still gets its snapshot", async () => {
    const w = await gated();
    const first = snapshotFor(w.env, Date.now());
    expect(await read(w, page(PROFILE), 40)).toEqual({ lockdown: "off", problem: "unavailable" });
    expect(w.waits).toEqual([]);
    w.open();
    expect(await first).toMatchObject({ ok: true, freshness: "Fresh" });
    expect(w.reads.count).toBe(1);
  });

  it("given Lockdown, then the read the page started is still handed over", async () => {
    const w = await gated();
    w.env.FERMATA = { lockdownState: async () => "on" };
    expect(await read(w, page(PROFILE), 1_000)).toEqual({ lockdown: "on" });
    expect(w.waits).toHaveLength(1);
    w.open();
    await Promise.all(w.waits);
  });

  it("given a held copy that is stale but usable, when the page's wait runs out, then it still plans and reads", async () => {
    const w = await world();
    await read(w, page(PROFILE));
    w.reg.breakWith("hang");
    advance(FRESH_MS);
    const started = Date.now();
    const a = await read(w, page(PROFILE), 5_000);
    expect(ends(a)).toEqual(["answered:ok"]);
    // The registry's own bound, not the page's whole deadline.
    expect(Date.now() - started).toBeLessThan(3_500);
  });

  it("given a page with a fresh copy held, then no read is made or handed over", async () => {
    const w = await world();
    await read(w, page(PROFILE));
    expect([w.reg.reads.count, w.waits.length]).toEqual([1, 1]);
    await read(w, page(PROFILE, post(SLUG)));
    expect([w.reg.reads.count, w.waits.length]).toEqual([1, 1]);
  });
});
