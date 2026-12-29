// The home Page's Copy in KV (OVT-0011, D-402), in the Workers runtime: a
// real local KV namespace, the real Cache API in a data centre that has
// nothing, and a fake Cadence. When KV's Copy shows, when it never does,
// what writes it and what removes it.
import { env } from "cloudflare:workers";
import type { MotifState } from "@polyphony/counterpoint";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PagesConfig } from "../../src/domain/compose/config.ts";
import { restingTables } from "../../src/domain/compose/resting.ts";
import type { PageName } from "../../src/domain/compose/source.ts";
import { serveFuguePage } from "../../src/shell/pages/fugue.ts";
import { HOME_COPY_KEY, homeCopy } from "../../src/shell/pages/home-copy.ts";
import { KINDS, NOW, own, pageInput } from "../fixtures/compose.ts";
import { p, pageAnswer, textItem } from "../fixtures/fugue-page.ts";

const PAGES: PagesConfig = { pageDeadlineMs: 2_000, readDeadlineMs: 1_600, sourceDeadlineMs: 600, refreshDeadlineMs: 5_000, copyFreshSecs: 60, copyStaleSecs: 3_600, retrySecs: 45 };
interface LocalKv {
  get(key: string): Promise<string | null>;
  put(key: string, text: string): Promise<void>;
  delete(key: string): Promise<void>;
}
const KV = (env as unknown as { HOME_COPY: LocalKv }).HOME_COPY;
const pageOf = (words: string) => pageAnswer([textItem(p(words))], { title: "Home" });
const [KEPT, NEW, CONFIG] = ["Kept words", "New words", "Words of config."];

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const never = () => new Promise<never>(() => undefined);
const failed = (code: string) => ({ read: { type: "failed" }, code });
const refused = (code: string) => ({ read: { type: "refused" }, code });
const found = (value: unknown) => ({ read: { type: "answered", items: 1 }, code: "ok", value });

const keep = (age: number, value: unknown = pageOf(KEPT)) => KV.put(HOME_COPY_KEY, JSON.stringify({ made_at: NOW - age, value }));
const kept = async () => JSON.parse((await KV.get(HOME_COPY_KEY)) ?? "null") as { made_at: number; value: unknown } | null;

let worlds = 0;

/** A data centre with nothing in its cache. KV is shared between them. */
function world() {
  const environment = `kv-${++worlds}`;
  const w = {
    ms: NOW * 1000,
    state: "Online" as MotifState,
    source: failed("transport") as object,
    /** The whole answer, when it isn't the source's. */
    answer: null as object | null,
    kv: KV as unknown,
    calls: [] as string[],
    logged: [] as [string, string | null][],
    resting: restingTables(PAGES),
    /** KV as this page has it, telling which of its methods were called. */
    counted: (over: Partial<Record<"get" | "put" | "delete", () => Promise<unknown>>> = {}) => {
      const call = (m: "get" | "put" | "delete") => (...args: unknown[]) => (w.calls.push(m), over[m]?.() ?? (KV[m] as (...a: unknown[]) => Promise<unknown>).apply(KV, args));
      w.kv = { get: call("get"), put: call("put"), delete: call("delete") };
    },
    /** The copy keys of each source read: with any, Cadence reads nothing and says so. */
    spared: [] as (readonly string[])[],
    readSource: (_kind?: string, _args?: string, _deadlineMs?: number, spared: readonly string[] = []) => {
      w.spared.push(spared);
      const source = spared.length ? { read: { type: "not_read" }, code: "fresh_copy" } : w.source;
      return Promise.resolve(bytes(w.answer ?? { lockdown: "off", state: w.state, key: "k", ...source }));
    },
    /** How often Panels were asked for. */
    pages: 0,
    readPage: (text: string) => {
      w.pages += 1;
      let own = 0;
      const items = (JSON.parse(text) as { blocks: unknown[] }).blocks.map(() => ({ type: "own", own: own++ }));
      return Promise.resolve(bytes({ lockdown: "off", plan: { type: "page", items }, motifs: {}, panels: [] }));
    },
    async ask(name: PageName = { slot: "home" }) {
      const work: Promise<unknown>[] = [];
      const home = pageInput({ kinds: KINDS, own: [own("config", "config")] });
      const from = Date.now();
      const got = await serveFuguePage(
        w,
        { name, home, places: [], homeCopy: w.kv, pages: PAGES, environment, origin: "https://site.example", format: "markdown", hsts: true, startedMs: w.ms },
        (outcome, { reason }) => w.logged.push([outcome, reason]),
        { waitUntil: (q) => work.push(q), now: () => w.ms + (Date.now() - from), resting: w.resting },
      );
      await Promise.all(work);
      return { status: got?.status ?? 404, body: got?.body ?? "", source: got?.headers["polyphony-home-source"] };
    },
  };
  return w;
}

beforeEach(() => KV.delete(HOME_COPY_KEY));
afterEach(() => void vi.useRealTimers());

type World = ReturnType<typeof world>;
/** Timers that run by hand, so that how fast this machine is uses up none of the page's time (FU-1055). */
const timersByHand = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

/** Asks for the page and lets time pass only once KV is asked, for which `get` stands in. */
async function askOnceKvIsAsked(w: World, get: () => Promise<unknown>) {
  timersByHand();
  const reached = new Promise<void>((r) => w.counted({ get: () => (r(), get()) }));
  const from = Date.now();
  const asked = w.ask().then((got) => ({ ...got, tookMs: Date.now() - from }));
  await reached;
  await vi.runAllTimersAsync();
  return asked;
}

/** Asks for the page with a KV that answers `text` only after the page is served. No time passes: a page that waited for KV would never be served. */
async function askBeforeKvAnswers(w: World, text: string | null) {
  timersByHand();
  let answer: () => void = () => undefined;
  w.counted({ get: () => new Promise((r) => (answer = () => r(text))) });
  const push = w.logged.push.bind(w.logged);
  const served = new Promise<void>((r) => (w.logged.push = (...l) => (r(), push(...l))));
  const asked = w.ask();
  await served;
  answer();
  return asked;
}

describe("given a data centre with no Copy of the home Page (OVT-0011)", () => {
  it.each(["transport", "deadline", "limited"])("then while Fugue's read fails as %s, KV's Copy shows, marked 'as of'", async (code) => {
    const w = world();
    w.source = failed(code);
    await keep(600);
    const got = await w.ask();
    expect(got.body).toMatch(/As of .*Kept words/s);
    expect(got.source).toBe("page");
    expect(await kept()).toMatchObject({ made_at: NOW - 600 });
  });

  it("then it shows too while the key rests after a failure", async () => {
    const w = world();
    await w.ask();
    await keep(600);
    expect((await w.ask()).body).toContain(KEPT);
    expect(w.spared.map((keys) => keys.length)).toEqual([0, 1]);
  });

  it("then Fugue's own answer shows instead whenever there is one", async () => {
    const w = world();
    w.source = found(pageOf(NEW));
    await keep(10);
    const got = await w.ask();
    expect(got.body).toContain(NEW);
    expect(got.body).not.toMatch(/Kept words|As of/);
  });

  it("then a failure that beats KV to it waits for the Copy, and the page is still in time", async () => {
    const w = world();
    await keep(600);
    const text = await KV.get(HOME_COPY_KEY);
    const got = await askOnceKvIsAsked(w, () => new Promise((r) => setTimeout(() => r(text), 200)));
    expect(got.body).toContain(KEPT);
    expect(got.tookMs).toBe(200);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["hangs", never],
    ["fails", () => Promise.reject(new Error("down"))],
    ["throws at once", () => { throw new Error("down"); }],
  ])("then a KV that %s costs only its Copy, and no more than half the reads' time", async (_, get) => {
    const w = world();
    const got = await askOnceKvIsAsked(w, get);
    expect(got).toMatchObject({ status: 200, source: "config" });
    expect(got.tookMs).toBeLessThanOrEqual(PAGES.readDeadlineMs / 2);
  });

  it("then nothing waits for KV when no Copy could show", async () => {
    for (const [answer, source] of [[{ lockdown: "on" }, {}], [null, refused("not_offered")], [null, found(pageOf(NEW))]] as const) {
      const w = world();
      Object.assign(w, { answer, source });
      await askBeforeKvAnswers(w, null);
      expect(w.calls[0]).toBe("get");
    }
  });

  it("then a Copy that comes after Fugue's answer asks for no Panels", async () => {
    const w = world();
    w.source = found(pageOf(NEW));
    await keep(10);
    const text = await KV.get(HOME_COPY_KEY);
    await askBeforeKvAnswers(w, text);
    expect(w.pages).toBe(1);
  });

  it("then a data centre with a Copy of its own shows that one, and doesn't ask KV", async () => {
    const w = world();
    w.source = found(pageOf(NEW));
    await w.ask();
    await keep(0);
    w.ms += 100_000;
    w.source = failed("transport");
    w.counted();
    expect((await w.ask()).body).toMatch(/As of .*New words/s);
    expect(w.calls).toEqual([]);
  });

  it("then a /pages/ page never asks KV", async () => {
    const w = world();
    w.counted();
    w.source = found(pageOf(NEW));
    await w.ask({ slug: "home" });
    w.source = refused("not_found");
    await w.ask({ slug: "gone" });
    expect(w.calls).toEqual([]);
  });

  it("then a deploy without the binding serves its page as before", async () => {
    for (const none of [undefined, null, {}, "x"]) {
      const w = world();
      w.kv = none;
      expect(await w.ask()).toMatchObject({ status: 200, source: "config" });
    }
  });
});

describe("security: given KV's Copy and the Owner's stop switches", () => {
  it.each<[string, object]>([
    ["Lockdown on", { answer: { lockdown: "on" } }],
    ["Lockdown unknown", { answer: { lockdown: "unknown" } }],
    ["a problem", { answer: { lockdown: "off", problem: "unavailable" } }],
    ["Fugue Disabled", { state: "Disabled" }],
    ["Fugue not offered", { source: refused("not_offered") }],
  ])("then with %s nothing of it shows, and it is left alone", async (_, set) => {
    for (const age of [10, 600]) {
      const w = world();
      Object.assign(w, set);
      await keep(age);
      const got = await w.ask();
      expect(got.body).not.toContain(KEPT);
      expect(got.body).toContain(CONFIG);
      expect(await kept()).toMatchObject({ made_at: NOW - age });
    }
  });

  it.each<[string, string]>([
    ["text that isn't JSON", "{"],
    ["no date", JSON.stringify({ value: pageOf(KEPT) })],
    ["a date ahead", JSON.stringify({ made_at: NOW + 100, value: pageOf(KEPT) })],
    ["a date past the stale limit", JSON.stringify({ made_at: NOW - 3_601, value: pageOf(KEPT) })],
    ["another shape", JSON.stringify({ made_at: NOW - 10, value: { title: KEPT } })],
  ])("then a value with %s is no Copy, and the next good answer replaces it", async (_, text) => {
    const w = world();
    await KV.put(HOME_COPY_KEY, text);
    expect((await w.ask()).body).not.toContain(KEPT);
    const next = world();
    next.source = found(pageOf(NEW));
    await next.ask();
    expect(await kept()).toEqual({ made_at: NOW, value: pageOf(NEW) });
  });
});

describe("given what is written to KV and removed (D-402)", () => {
  it("then a good answer is written once, dated from when Fugue was asked, and not again while it says the same", async () => {
    const w = world();
    w.source = found(pageOf(KEPT));
    const read = w.readSource;
    w.readSource = () => ((w.ms += 7_000), read());
    await w.ask();
    expect(await kept()).toEqual({ made_at: NOW, value: pageOf(KEPT) });
    const other = world();
    other.counted();
    other.source = found(pageOf(KEPT));
    other.ms += 1_800_000;
    await other.ask();
    expect(other.calls).toEqual(["get"]);
    expect(await kept()).toMatchObject({ made_at: NOW });
  });

  it("then it is written again when it says something new, or once its date passes half the stale limit", async () => {
    for (const [words, secs] of [[NEW, 1], [KEPT, 1_801]] as const) {
      await keep(0);
      const w = world();
      w.ms += secs * 1000;
      w.source = found(pageOf(words));
      await w.ask();
      expect(await kept()).toEqual({ made_at: NOW + secs, value: pageOf(words) });
    }
  });

  it("then an answer asked for earlier never replaces a later one's", async () => {
    await keep(-5);
    const copy = homeCopy(KV, PAGES.copyStaleSecs);
    await copy?.put({ madeAt: NOW, value: pageOf(NEW) }, NOW + 9);
    expect(await kept()).toMatchObject({ made_at: NOW + 5, value: pageOf(KEPT) });
  });

  it("then a late read's answer is written after the response, from the one more try", async () => {
    const w = world();
    const read = w.readSource;
    let n = 0;
    w.readSource = () => ((w.source = ++n === 1 ? failed("deadline") : found(pageOf(NEW))), read());
    expect((await w.ask()).source).toBe("config");
    expect((await kept())?.value).toEqual(pageOf(NEW));
  });

  it.each<[string, object]>([
    ["not_found", refused("not_found")],
    ["opaque", { read: { type: "opaque" }, code: "opaque" }],
  ])("then Fugue's %s removes it", async (_, source) => {
    await keep(10);
    const w = world();
    w.source = source;
    expect((await w.ask()).body).not.toContain(KEPT);
    expect(await kept()).toBeNull();
  });

  it("then it goes though this data centre had a Copy of its own", async () => {
    const w = world();
    w.source = found(pageOf(KEPT));
    await w.ask();
    w.ms += 100_000;
    w.source = refused("not_found");
    await w.ask();
    expect(await kept()).toBeNull();
  });

  it("then with nothing there, a no deletes nothing: KV limits writes to one key", async () => {
    const w = world();
    w.counted();
    w.source = refused("not_found");
    await w.ask();
    expect(w.calls).toEqual(["get"]);
  });

  it("then with no answer from the lookup, a no still deletes and a good answer isn't written", async () => {
    const down = () => Promise.reject(new Error("down"));
    const w = world();
    w.counted({ get: down });
    w.source = refused("not_found");
    await w.ask();
    expect(w.calls).toEqual(["get", "delete"]);
    const x = world();
    x.counted({ get: down });
    x.source = found(pageOf(NEW));
    await x.ask();
    expect(x.calls).toEqual(["get"]);
    expect(x.logged.toSorted()).toEqual([["page_copy_failed", "home_store"], ["page_ok", null]]);
  });

  it("then a write or a removal that fails is one line in the log, naming nothing", async () => {
    for (const [source, over, says] of [[found(pageOf(NEW)), "put", "home_store"], [refused("not_found"), "delete", "home_remove"]] as const) {
      await keep(10);
      const w = world();
      w.counted({ [over]: () => Promise.reject(new Error("New words")) });
      w.source = source;
      await w.ask();
      expect(w.logged.filter(([outcome]) => outcome === "page_copy_failed")).toEqual([["page_copy_failed", says]]);
      expect(JSON.stringify(w.logged)).not.toMatch(/words|home-page/);
    }
  });

  it("then KV drops it by itself at the stale limit, or KV's own least time", async () => {
    for (const [secs, ttl] of [[3_600, 3_600], [30, 60]] as const) {
      const options: unknown[] = [];
      const kv = { get: () => Promise.resolve(null), put: (_k: string, _t: string, o: unknown) => (options.push(o), Promise.resolve()), delete: () => Promise.resolve() };
      await homeCopy(kv, secs)?.put({ madeAt: NOW, value: 1 }, NOW);
      expect(options).toEqual([{ expirationTtl: ttl }]);
    }
  });
});
