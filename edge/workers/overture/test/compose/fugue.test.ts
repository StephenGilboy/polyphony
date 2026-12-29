// A Fugue Page served (OVT-0011, D-384, D-395, D-402), in the Workers
// runtime: the real Cache API, Counterpoint's own rules, and a fake Cadence
// whose Lockdown, Fugue, Page and Panels the test sets. What `/` and
// `/pages/<slug>` show for every answer, what becomes of the Page's Copy,
// and how the page's time is shared.
import { type MotifHealth, type MotifState, type PageBlock, type PanelArgs, type ReadResult, type Registry, copyKey, planPage } from "@polyphony/counterpoint";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PagesConfig } from "../../src/domain/compose/config.ts";
import { MAX_RESTING, type RestingTables, restingTables } from "../../src/domain/compose/resting.ts";
import type { PageName } from "../../src/domain/compose/source.ts";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { serveFuguePage } from "../../src/shell/pages/fugue.ts";
import type { PageLine } from "../../src/shell/pages/visit.ts";
import { KINDS, NOW, own, pageInput } from "../fixtures/compose.ts";
import { type PageItem, h, p, pageAnswer, panelItem, textItem } from "../fixtures/fugue-page.ts";

const PAGES: PagesConfig = { pageDeadlineMs: 2_000, readDeadlineMs: 1_600, sourceDeadlineMs: 600, refreshDeadlineMs: 5_000, copyFreshSecs: 60, copyStaleSecs: 3_600, retrySecs: 45 };
const ONLINE: MotifHealth = { state: "Online", reason: "ProbeRecovered", failures: 0, successes: 0, last_change_at: 1, last_probe_at: 1, probe_due: false, digest: "0".repeat(64) };
const REGISTRY: Registry = { version: 1, history: [], motifs: { fugue: ONLINE, tonic: ONLINE } };
const LINE = "Some parts of this page may be missing right now.";
const [CONFIG, WORDS, PANEL, NOTE, LINK] = ["Words of config.", "The owner's words", "post one", "Latest can't load right now.", "https://example.com/blog"];

const keyOf = (kind: string, args: PanelArgs): string => {
  const k = copyKey(kind, args, "public");
  if (!k.ok || k.value === null) throw new Error("no key");
  return k.value;
};
const HOME_KEY = keyOf("fugue.page", { slot: "home" });
const LATEST_KEY = keyOf("fugue.latest", {});

type Got = { readonly read: ReadResult; readonly code: string; readonly value?: unknown };
const failed = (code: string): Got => ({ read: { type: "failed" }, code });
const refused = (code: string): Got => ({ read: { type: "refused" }, code });
const OPAQUE: Got = { read: { type: "opaque" }, code: "opaque" };
const pageOf = (...items: PageItem[]) => pageAnswer(items, { title: "About it" });
const found = (value: unknown): Got => ({ read: { type: "answered", items: 1 }, code: "ok", value });
const lines = (...l: string[]): Got => ({ read: { type: "answered", items: l.length }, code: "ok", value: { lines: l } });
const latest = panelItem("fugue.latest");
const PAGE = pageOf(textItem(p(WORDS)), latest);

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const never = () => new Promise<never>(() => undefined);

type Read = { readonly what: "source" | "panels"; readonly deadlineMs: number; readonly skipped: readonly string[]; readonly blocks?: readonly PageBlock[] };

let worlds = 0;

/** What pages of one isolate in one data centre share, whatever their place. */
interface Shared {
  readonly environment: string;
  readonly tables: RestingTables | undefined;
}
const shared = (pages = PAGES): Shared => ({ environment: `fugue-${++worlds}`, tables: restingTables(pages) });

/** One isolate, data centre and Cadence of a test's own, or `beside` another page's. `slug` true is one of them. `real` lets time pass by itself. */
function world({ slug = false as boolean | string, pages = PAGES, real = false, beside = shared(pages) } = {}) {
  const { environment } = beside;
  const of = slug === true ? "about" : slug;
  const key = of === false ? HOME_KEY : keyOf("fugue.page", { slug: of });
  const name: PageName = of === false ? { slot: "home" } : { slug: of };
  const from = Date.now();
  const w = {
    ms: NOW * 1000,
    /** What the source read is told, when Lockdown is off. */
    page: found(PAGE) as Got,
    panel: lines(PANEL) as Got,
    state: "Online" as MotifState,
    live: ["fugue", "tonic"],
    /** Replace one of Cadence's methods whole when set. */
    source: null as null | ((deadlineMs: number) => Promise<unknown>),
    panels: null as null | ((deadlineMs: number, blocksText: string) => Promise<unknown>),
    reads: [] as Read[],
    logged: [] as { outcome: string; reason: string | null; status: number }[],
    /** The Resting table of this page's place. */
    resting: (beside.tables ?? restingTables(pages))[of === false ? "home" : "path"],
    store: copyStore(environment, "https://site.example", pages.copyStaleSecs),
    now: () => w.ms + (real ? Date.now() - from : 0),
    copy: async (k = key) => (await w.store.find([k], 1_000)).get(k),
    /** Keeps a Copy of the Page made `age` seconds ago, and forgets what was read. */
    keep: (age: number, value: unknown = PAGE) => w.store.put(key, { madeAt: NOW - age, value }),
    async readSource(kind: string, argsText: string, deadlineMs: number, skipped: readonly string[]) {
      w.reads.push({ what: "source", deadlineMs, skipped });
      expect([kind, JSON.parse(argsText)]).toEqual(["fugue.page", name]);
      if (w.source !== null) return (await w.source(deadlineMs)) as Uint8Array;
      const got = skipped.includes(key) ? { read: { type: "not_read" }, code: "fresh_copy" } : w.page;
      return bytes({ lockdown: "off", state: w.state, key, ...got });
    },
    async readPage(text: string, deadlineMs: number, skipped: readonly string[]) {
      w.reads.push({ what: "panels", deadlineMs, skipped, blocks: (JSON.parse(text) as { blocks: PageBlock[] }).blocks });
      if (w.panels !== null) return (await w.panels(deadlineMs, text)) as Uint8Array;
      return w.planned(text, skipped);
    },
    planned(text: string, skipped: readonly string[] = []) {
      const r = planPage("public", text, w.live, REGISTRY);
      if (!r.ok) throw new Error(r.error.type);
      const kept = (r.value.type === "page" ? r.value.items : []).flatMap((i) => (i.type === "panel" && i.read ? [i] : []));
      const panels = kept.map((i) => ({ section: i.section, key: keyOf(i.kind, i.args), ...(skipped.includes(keyOf(i.kind, i.args)) ? { read: { type: "not_read" }, code: "fresh_copy" } : w.panel) }));
      return bytes({ lockdown: "off", plan: r.value, motifs: kept.length === 0 ? {} : { fugue: w.state, tonic: w.state }, panels });
    },
    async ask(leave = false) {
      const work: Promise<unknown>[] = [];
      const home = pageInput({ kinds: KINDS, own: [own("config", "config")], links: [{ label: "Blog", href: LINK }] });
      const got = await serveFuguePage(
        w,
        { name, home, places: [], pages, environment, origin: "https://site.example", format: "markdown", hsts: true, startedMs: w.now() },
        (outcome, { reason, status }: PageLine) => w.logged.push({ outcome, reason, status }),
        { waitUntil: (q) => work.push(q), now: w.now, ...(beside.tables && { resting: beside.tables }) },
      );
      if (!leave) await Promise.all(work);
      return { status: got?.status ?? 404, body: got?.body ?? "", headers: got?.headers ?? {}, cache: got?.headers["cache-control"], source: got?.headers["polyphony-home-source"], work };
    },
  };
  return w;
}

afterEach(() => (vi.useRealTimers(), void vi.restoreAllMocks()));

/** Serves a page with timers that run by hand, and only once Cadence is asked for the Page: how fast this machine is uses up none of the page's time. */
async function askByHand(w: ReturnType<typeof world>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const source = w.source;
  const reached = new Promise<void>((r) => (w.source = (ms) => (r(), source === null ? never() : source(ms))));
  const from = Date.now();
  const asked = w.ask(true).then((got) => ({ ...got, tookMs: Date.now() - from }));
  await reached;
  await vi.runAllTimersAsync();
  return asked;
}

describe("given a Page that comes so late that its Panels have less than half of the reads' time (OVT-0011)", () => {
  /** Cadence has the Page `ms` after it was asked, and can't tell Lockdown when it is asked for the Panels. */
  const slow = (ms: number, panels: unknown) => {
    const w = world();
    w.source = async () => (await sleep(0), (w.ms += ms), bytes({ lockdown: "off", state: "Online", key: HOME_KEY, ...found(PAGE) }));
    w.panels = async () => bytes(panels);
    return w;
  };

  it.each([
    ["Lockdown unknown", { lockdown: "unknown" }, "config", "lockdown_unknown:page_late"],
    ["a problem", { lockdown: "off", problem: "x" }, "page", "problem:page_late"],
  ])("then the log says so beside %s", async (_, panels, source, reason) => {
    const w = slow(900, panels);
    expect((await w.ask()).source).toBe(source);
    expect(w.logged).toEqual([{ outcome: "page_degraded", reason, status: 200 }]);
  });

  it("then a Page in good time leaves the reason as it is", async () => {
    const w = slow(20, { lockdown: "unknown" });
    await w.ask();
    expect(w.logged).toEqual([{ outcome: "page_degraded", reason: "lockdown_unknown", status: 200 }]);
  });

  it("then nothing is said of it when the Panels were asked for beside it", async () => {
    const w = slow(900, { lockdown: "unknown" });
    await w.keep(600);
    await w.ask();
    expect(w.logged).toEqual([{ outcome: "page_degraded", reason: "lockdown_unknown", status: 200 }]);
  });

  it("then a Page whose Panels were read all the same is an ordinary page", async () => {
    const w = slow(900, null);
    w.panels = async (_, text) => w.planned(text);
    expect((await w.ask()).body).toContain(PANEL);
    expect(w.logged).toEqual([{ outcome: "page_ok", reason: null, status: 200 }]);
  });
});

describe("given a Fugue that hangs (OVT-0011)", () => {
  /** Cadence gives up on Fugue at the deadline it was given, and says so a moment after. */
  const hangs = (w: ReturnType<typeof world>) => {
    w.source = async (ms) => (await sleep(ms + 60), bytes({ lockdown: "off", state: "Online", key: "k", ...failed("deadline") }));
  };
  const TIGHT: PagesConfig = { ...PAGES, pageDeadlineMs: 900, readDeadlineMs: 700, sourceDeadlineMs: 300 };

  it.each([
    ["fresh", 10, false],
    ["stale", 600, true],
  ])("then a %s Copy shows with its Panels, inside the page's deadline", async (_, age, marked) => {
    const w = world({ pages: TIGHT, real: true });
    hangs(w);
    await w.keep(age);
    const got = await askByHand(w);
    expect(got.tookMs).toBeLessThan(TIGHT.pageDeadlineMs);
    expect(got.body).toContain(WORDS);
    expect(got.body).toContain(PANEL);
    expect(got.body.includes("As of ")).toBe(marked);
    expect([got.status, got.source]).toEqual([200, "page"]);
  });

  it("then its Panels are asked for beside it, with all of the reads' time, and once", async () => {
    const w = world({ pages: TIGHT, real: true });
    hangs(w);
    await w.keep(600);
    await askByHand(w);
    const [source, panels, ...more] = w.reads;
    expect([source?.what, panels?.what, more.filter((r) => r.what === "panels")]).toEqual(["source", "panels", []]);
    expect(source?.deadlineMs).toBeLessThanOrEqual(300);
    expect(panels?.deadlineMs).toBeGreaterThan(500);
  });

  it("then without a Copy / is the config's home and a path page a 503, neither kept", async () => {
    for (const slug of [false, true]) {
      const w = world({ slug, pages: TIGHT, real: true });
      hangs(w);
      const got = await askByHand(w);
      vi.useRealTimers();
      expect([got.status, got.cache, got.source]).toEqual(slug ? [503, "no-store", undefined] : [200, "no-store", "config"]);
      expect(got.body.includes(CONFIG)).toBe(!slug);
      expect(w.logged[0]?.reason).toBe("deadline");
    }
  });

  it("then a Cadence that hangs instead shows no Copy, however fresh", async () => {
    const w = world({ pages: TIGHT, real: true });
    w.source = never;
    await w.keep(1);
    const got = await askByHand(w);
    expect(got.body).not.toContain(WORDS);
    expect(got.body).toContain(LINE);
    expect(w.logged).toEqual([{ outcome: "page_degraded", reason: "no_answer", status: 200 }]);
  });
});

describe("given every answer, every Copy and every state (OVT-0011, the plan's table)", () => {
  const SOURCES = { good: found(PAGE), "not found": refused("not_found"), opaque: OPAQUE, "not offered": refused("not_offered"), "bad arguments": refused("invalid_arguments"), failed: failed("transport"), late: failed("deadline"), "wrong shape": found({ body: 7 }) } as const;
  const WHOLE = { problem: { lockdown: "off", problem: "unavailable" }, "lockdown on": { lockdown: "on" }, "lockdown unknown": { lockdown: "unknown" }, "not probed": { lockdown: "off", plan: "not_found" }, unreadable: 7 } as const;
  const PANELS = ["good", "refused plan", "no answer", "lockdown on", "lockdown unknown", "says Disabled"] as const;
  const COPIES = { none: null, fresh: 10, stale: 600, old: 3_601 } as const;
  type Shows = "page" | "config" | "config+line" | "paused";

  /** The plan's table, said again here in the order a reader would check it. */
  function expected(source: string, state: MotifState, copy: keyof typeof COPIES, panels: (typeof PANELS)[number]): { shows: Shows; general: boolean; asOf: boolean; path: number } {
    const none = (shows: Shows, path: number) => ({ shows, general: shows === "config+line", asOf: false, path });
    if (source === "lockdown on") return none("paused", 503);
    if (["problem", "lockdown unknown", "unreadable"].includes(source)) return none("config+line", 503);
    if (source === "not probed") return none("config", 404);
    if (state === "Disabled") return none("config", 503);
    const usable = copy === "fresh" || copy === "stale";
    // Only a fresh Copy spares Fugue the read, so then its answer doesn't matter.
    if (copy !== "fresh") {
      if (source === "not found" || source === "not offered") return none("config", 404);
      if (source === "opaque" || source === "bad arguments") return none("config", 503);
      if (source !== "good" && !usable) return none("config", 503);
    }
    if (panels === "lockdown on") return none("paused", 503);
    if (panels === "lockdown unknown") return none("config+line", 503);
    if (panels === "says Disabled") return none("config", 503);
    return { shows: "page", general: panels !== "good", asOf: copy === "stale" && source !== "good", path: 200 };
  }

  const cases = [...Object.keys(SOURCES), ...Object.keys(WHOLE)].flatMap((source) => (Object.keys(COPIES) as (keyof typeof COPIES)[]).map((copy) => [source, copy] as const));

  it.each(cases)("then with the source read %s and the Copy %s, / and /pages/ show what the table says, in every state and Panel read", async (source, copy) => {
    // Offline differs from Online only in what Cadence can read, so one Panel read covers it.
    for (const state of ["Online", "Offline", "Disabled"] as const)
      for (const panels of state === "Offline" ? (["good"] as const) : PANELS)
        for (const slug of [false, true]) {
          const w = world({ slug });
          w.state = state;
          if (source in SOURCES) w.page = SOURCES[source as keyof typeof SOURCES];
          else w.source = () => Promise.resolve(bytes(WHOLE[source as keyof typeof WHOLE]));
          w.panels = async (_ms, text) => {
            if (panels === "good") return w.planned(text);
            if (panels === "refused plan") return bytes({ lockdown: "off", problem: "bad_request" });
            if (panels === "no answer") throw new Error("gone");
            if (panels === "says Disabled") return bytes({ ...(JSON.parse(new TextDecoder().decode(w.planned(text))) as object), motifs: { fugue: "Disabled" } });
            return bytes({ lockdown: panels.slice("lockdown ".length) });
          };
          const age = COPIES[copy];
          if (age !== null) await w.keep(age);
          const got = await w.ask();
          const want = expected(source, state, copy, panels);
          const why = JSON.stringify({ state, panels, slug });
          const page = want.shows === "page";
          expect(got.status, why).toBe(slug ? want.path : 200);
          expect(got.body.includes(WORDS), why).toBe(page);
          expect(got.body.includes("As of "), why).toBe(want.asOf);
          expect(got.source, why).toBe(slug ? undefined : page ? "page" : "config");
          expect(got.headers["retry-after"], why).toBe(got.status === 503 ? "45" : undefined);
          if (got.status === 404) continue;
          expect(got.body.includes("Paused by the owner"), why).toBe(want.shows === "paused");
          expect(got.body.includes(LINE), why).toBe(want.general || (got.status === 503 && want.shows !== "paused"));
          expect(got.body, why).toContain("https://example.com/mcp");
          if (!slug) {
            expect(got.body, why).toContain(LINK);
            expect(got.body.includes(CONFIG), why).toBe(!page);
          }
          // Whole pages alone may be kept by a browser: the Page with its Panels, and the config's home when there is no Page.
          const whole = (page && panels === "good") || (source === "not found" && copy !== "fresh" && state !== "Disabled");
          expect(got.cache, why).toBe(whole ? "public, max-age=0, must-revalidate" : "no-store");
        }
  });
});

describe("given a Copy of the Page past the fresh time (D-402)", () => {
  const NEW = pageOf(textItem(p("The owner's new words")), panelItem("tonic.profile"));

  it("then Fugue is asked first, and its new Page shows at once with the new Page's own Panels", async () => {
    const w = world();
    await w.keep(61);
    w.page = found(NEW);
    const got = await w.ask();
    expect(got.body).toContain("The owner's new words");
    expect(got.body).toContain("From Tonic.");
    expect(got.body).not.toMatch(/As of|The owner's words|Latest/);
    expect(w.reads.map((r) => [r.what, r.blocks?.at(-1)])).toEqual([["source", undefined], ["panels", expect.objectContaining({ kind: "fugue.latest" })], ["panels", expect.objectContaining({ kind: "tonic.profile" })]]);
    expect(await w.copy()).toMatchObject({ madeAt: NOW, value: { body: NEW.body } });
  });

  it("then the read made for the old Page leaves nothing: no Copy, and its keys go back", async () => {
    const w = world();
    await w.keep(61);
    w.page = found(NEW);
    // The old Page's Panel failed before and its rest is over, so this visit takes its key.
    w.resting.rest(LATEST_KEY, w.ms - 45_000);
    await w.ask();
    expect(await w.copy(LATEST_KEY)).toBeUndefined();
    expect(w.resting.rests(LATEST_KEY, w.ms)).toBe(false);
    expect(w.resting.due(LATEST_KEY, w.ms)).toBe(true);
  });

  it.each<[string, Got]>([
    ["has changed", found(NEW)],
    ["is gone", refused("not_found")],
  ])("then a key that read took before Fugue said the Page %s goes back to the next visit", async (_, got) => {
    const w = world();
    await w.keep(61);
    w.resting.rest(LATEST_KEY, w.ms - 45_000);
    const taken = Promise.withResolvers<void>();
    w.panels = async (_ms, text) => {
      if (w.resting.rests(LATEST_KEY, w.ms)) taken.resolve();
      return w.planned(text);
    };
    // Fugue answers only once the Panels have been asked for.
    w.source = async () => {
      await taken.promise;
      return bytes({ lockdown: "off", state: "Online", key: "k", ...got });
    };
    await w.ask();
    expect(w.resting.rests(LATEST_KEY, w.ms)).toBe(false);
    expect(w.resting.due(LATEST_KEY, w.ms)).toBe(true);
  });

  it("then a Page with the same Blocks and other words uses the read already made", async () => {
    const w = world();
    await w.keep(61);
    w.page = found(pageOf(textItem(p("Other words")), latest));
    const got = await w.ask();
    expect(got.body).toContain("Other words");
    expect(got.body).toContain(PANEL);
    expect(w.reads.map((r) => r.what)).toEqual(["source", "panels"]);
  });

  it("then a Page that is gone goes at once, with its Copy", async () => {
    const w = world();
    await w.keep(61);
    w.page = refused("not_found");
    expect((await w.ask()).body).not.toContain(WORDS);
    expect(await w.copy()).toBeUndefined();
    expect(await w.copy(LATEST_KEY)).toBeUndefined();
  });

  it("then within the fresh time Fugue isn't read, only its state asked for", async () => {
    const w = world();
    await w.keep(60);
    w.page = found(NEW);
    expect((await w.ask()).body).toContain(WORDS);
    expect(w.reads[0]).toMatchObject({ what: "source", skipped: [HOME_KEY] });
    expect(await w.copy()).toMatchObject({ madeAt: NOW - 60 });
  });
});

describe("given what becomes of the Page's Copy (D-402)", () => {
  it.each<[string, Got, boolean]>([
    ["Fugue's not found", refused("not_found"), false],
    ["an opaque refusal", OPAQUE, false],
    ["not offered", refused("not_offered"), true],
    ["bad arguments", refused("invalid_arguments"), true],
    ["a failure", failed("transport"), true],
    ["the page reads' limit", failed("limited"), true],
    ["a wrong shape", found({}), true],
  ])("then %s removes it only if it is Fugue's own no", async (_, got, stays) => {
    const w = world();
    await w.keep(600);
    w.page = got;
    await w.ask();
    expect((await w.copy()) !== undefined).toBe(stays);
  });

  it.each<[string, (w: ReturnType<typeof world>) => void]>([
    ["Fugue is Disabled, whatever the read says", (w) => Object.assign(w, { state: "Disabled", page: refused("not_found") })],
    ["Cadence hasn't probed Fugue yet", (w) => (w.source = () => Promise.resolve(bytes({ lockdown: "off", plan: "not_found" })))],
    ["Lockdown is on", (w) => (w.source = () => Promise.resolve(bytes({ lockdown: "on" })))],
    ["Cadence throws", (w) => (w.source = () => Promise.reject(new Error("down")))],
  ])("security: then while %s it is left alone and not shown", async (_, stop) => {
    const w = world();
    await w.keep(600);
    stop(w);
    expect((await w.ask()).body).not.toContain(WORDS);
    expect(await w.copy()).toMatchObject({ madeAt: NOW - 600 });
  });

  it("then a good read is kept, with its Panels', and the next visit reads neither", async () => {
    const w = world();
    expect((await w.ask()).body).toContain(WORDS);
    expect(await w.copy()).toEqual({ madeAt: NOW, value: PAGE });
    expect(await w.copy(LATEST_KEY)).toMatchObject({ value: { lines: [PANEL] } });
    w.reads.length = 0;
    await w.ask();
    expect(w.reads.map((r) => r.skipped)).toEqual([[HOME_KEY], [LATEST_KEY]]);
  });

  it("then its Copy is dated from when Fugue was asked, and never replaces one asked for later", async () => {
    for (const newer of [false, true]) {
      const w = world();
      w.source = async () => {
        w.ms += 5_000;
        if (newer) await w.store.put(HOME_KEY, { madeAt: NOW + 2, value: PAGE });
        return bytes({ lockdown: "off", state: "Online", key: HOME_KEY, ...w.page });
      };
      await w.ask();
      expect(await w.copy()).toMatchObject({ madeAt: newer ? NOW + 2 : NOW });
    }
  });

  it("then a late read is made once more after the response, with more time, and its Page is kept", async () => {
    const w = world();
    w.source = (ms) => Promise.resolve(bytes({ lockdown: "off", state: "Online", key: "k", ...(ms === PAGES.refreshDeadlineMs ? found(PAGE) : failed("deadline")) }));
    expect((await w.ask()).body).toContain(CONFIG);
    expect(await w.copy()).toMatchObject({ madeAt: NOW });
    expect(w.reads.map((r) => r.deadlineMs)).toEqual([600, PAGES.refreshDeadlineMs]);
  });

  it("then after any other failure the key rests, its stale Copy shows, and one visit tries again when the rest is over", async () => {
    const w = world();
    await w.keep(600);
    w.page = failed("transport");
    await w.ask();
    w.reads.length = 0;
    expect((await w.ask()).body).toMatch(/As of [^]*The owner's words/);
    expect(w.reads[0]?.skipped).toEqual([HOME_KEY]);
    w.ms += 45_000;
    w.page = found(PAGE);
    w.reads.length = 0;
    expect((await w.ask()).body).not.toContain("As of ");
    expect(w.reads[0]?.skipped).toEqual([]);
  });

  it("then a visit that took the key and learned nothing of the Page gives it back", async () => {
    const w = world();
    w.page = failed("transport");
    await w.ask();
    w.ms += 45_000;
    w.state = "Disabled";
    await w.ask();
    Object.assign(w, { state: "Online", page: found(PAGE) });
    expect((await w.ask()).body).toContain(WORDS);
  });

  it("security: then one planted in another shape is no Copy", async () => {
    const w = world();
    await w.keep(1, { body: { title: "x", blocks: [{ type: "block", block: { kind: "html", text: "planted" } }] } });
    expect((await w.ask()).body).not.toContain("planted");
    expect(w.reads[0]?.skipped).toEqual([]);
  });
});

describe("security: given a Page of which nothing shows (D-382)", () => {
  const gone: [string, PageItem[], (w: ReturnType<typeof world>) => void][] = [
    ["its Panels are ones the Viewer can't see", [panelItem("secret.thing"), panelItem("fugue.page", { slot: "home" })], () => undefined],
    ["its Panels have nothing in them", [latest], (w) => (w.panel = lines())],
    ["its only Panel is the site's numbers, and there are none", [panelItem("site.numbers")], () => undefined],
    ["it holds nothing", [], () => undefined],
  ];
  it.each(gone)("then where %s, everything a visitor gets is what they get with no Page", async (_, items, set) => {
    for (const slug of [false, true]) {
      const [w, none] = [world({ slug }), world({ slug })];
      w.page = found(pageOf(...items));
      set(w);
      none.page = refused("not_found");
      const [got, want] = [await w.ask(), await none.ask()];
      expect([got.status, got.body, got.headers]).toEqual([want.status, want.body, want.headers]);
      expect(got.status).toBe(slug ? 404 : 200);
    }
  });

  it("then while its Panel read has no answer, a /pages/ page is a 503 and / says something may be missing", async () => {
    for (const slug of [false, true]) {
      const w = world({ slug });
      w.page = found(pageOf(latest));
      w.panels = () => Promise.reject(new Error("down"));
      const got = await w.ask();
      expect([got.status, got.source]).toEqual(slug ? [503, undefined] : [200, "config"]);
      expect(got.body).toContain(LINE);
      expect(got.cache).toBe("no-store");
    }
  });

  it("then a Page with hidden Panels among its words is the same, headers too, as the Page without them", async () => {
    const [words, more] = [textItem(p(WORDS), h(2, "More")), textItem(p("And more."))];
    const answer = async (...items: PageItem[]) => {
      const w = world();
      w.page = found(pageOf(...items));
      const { status, body, headers } = await w.ask();
      return { status, body, headers, logged: w.logged };
    };
    const plain = await answer(words, latest, more);
    expect(await answer(panelItem("secret.thing"), words, latest, more, panelItem("fugue.latest", { limit: 3 }))).toEqual(plain);
  });

  it("then a Panel's note is something the Page shows", async () => {
    const w = world();
    w.page = found(pageOf(latest));
    w.panel = failed("transport");
    const got = await w.ask();
    expect(got.body).toContain(NOTE);
    expect(got.source).toBe("page");
  });
});

describe("given slow lookups of Copies (OVT-0011, the page's time)", () => {
  it("then the Page's read gives up its own time, so its Panels still have half", async () => {
    const pages: PagesConfig = { ...PAGES, sourceDeadlineMs: 800 };
    const w = world({ pages, real: true });
    const open = caches.open.bind(caches);
    vi.spyOn(caches, "open").mockImplementation(async (n) => (await sleep(150), open(n)));
    await w.ask(true);
    expect(w.reads[0]?.deadlineMs).toBeLessThanOrEqual(800 - 140);
  });

  it("then all of a page's lookups together have one slice of its time", async () => {
    // Timers that run by hand: what counts is the time given, not how fast this machine is.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const pages: PagesConfig = { ...PAGES, pageDeadlineMs: 1_600, readDeadlineMs: 800, sourceDeadlineMs: 300 };
    const w = world({ pages, real: true });
    vi.spyOn(caches, "open").mockImplementation(never);
    const from = Date.now();
    const asked = w.ask(true).then(({ body }) => ({ body, tookMs: Date.now() - from }));
    await vi.runAllTimersAsync();
    const { body, tookMs } = await asked;
    expect(body).toContain(WORDS);
    // The slice is 400 ms: two lookups with one each would take 800.
    expect(tookMs).toBeGreaterThanOrEqual(400);
    expect(tookMs).toBeLessThanOrEqual(401);
  });
});

// D-442: the other pages can use up only their own count. Whatever a page
// leaves behind that could stop a read is kept for its place alone; only
// Copies, which are the Motif's word, are shared.
describe("security: given the home page and another page in one isolate that show the same Panel (FU-852, D-442)", () => {
  const LIMITED = failed("limited");
  /** The last Panels' read of `w`: whether it asked for the Panel both show. */
  const asked = (w: ReturnType<typeof world>) => w.reads.filter((r) => r.what === "panels").map((r) => !r.skipped.includes(LATEST_KEY));
  const both = (beside = shared()) => ({ home: world({ beside }), other: world({ slug: true, beside }) });

  it.each([
    ["the other page", "the home page", "other", "home"],
    ["the home page", "the other page", "home", "other"],
  ] as const)("then a read refused as limited for %s leaves %s to read the Panel at once", async (_a, _b, flooded, spared) => {
    const pages = both();
    pages[flooded].panel = LIMITED;
    expect((await pages[flooded].ask()).body).toContain(NOTE);
    // Its own next visit leaves the Panel alone.
    await pages[flooded].ask();
    expect(asked(pages[flooded])).toEqual([true, false]);
    expect((await pages[spared].ask()).body).toContain(PANEL);
    expect(asked(pages[spared])).toEqual([true]);
  });

  it("then a refresh refused as limited after the other page's response leaves the home page to read at once", async () => {
    const { home, other } = both();
    other.panels = async (deadlineMs, text) => {
      other.panel = deadlineMs === PAGES.refreshDeadlineMs ? LIMITED : failed("deadline");
      return other.planned(text);
    };
    await other.ask();
    expect(asked(other)).toEqual([true, true]);
    expect(other.resting.rests(LATEST_KEY, other.ms)).toBe(true);
    expect((await home.ask()).body).toContain(PANEL);
    expect(asked(home)).toEqual([true]);
  });

  it("then a key the other page holds for a refresh under way doesn't stop the home page's read or its own refresh", async () => {
    const { home, other } = both();
    other.panels = async (deadlineMs, text) => {
      if (deadlineMs === PAGES.refreshDeadlineMs) return never();
      other.panel = failed("deadline");
      return other.planned(text);
    };
    await other.ask(true);
    expect(other.resting.rests(LATEST_KEY, other.ms)).toBe(true);
    home.panels = async (deadlineMs, text) => {
      home.panel = deadlineMs === PAGES.refreshDeadlineMs ? lines(PANEL) : failed("deadline");
      return home.planned(text);
    };
    await home.ask();
    expect(asked(home)).toEqual([true, true]);
    expect((await home.ask()).body).toContain(PANEL);
  });

  it("then more made-up addresses than a Resting table holds don't end the home page's rest", async () => {
    const beside = shared();
    const { home } = both(beside);
    home.panel = failed("transport");
    await home.ask();
    for (let i = 0; i <= MAX_RESTING; i++) {
      const made = world({ slug: `made-up-${i}`, beside });
      made.page = LIMITED;
      await made.ask();
    }
    await home.ask();
    expect(asked(home)).toEqual([true, false]);
  });

  it("then the isolate's own tables, which no test hands over, are apart too", async () => {
    const { home, other } = both({ environment: shared().environment, tables: undefined });
    other.panel = LIMITED;
    await other.ask();
    await other.ask();
    expect(asked(other)).toEqual([true, false]);
    expect((await home.ask()).body).toContain(PANEL);
    expect(asked(home)).toEqual([true]);
  });

  it("then a limited read leaves the Copy they share as it was, and a good one is a Copy for both", async () => {
    const { home, other } = both();
    await home.ask();
    const kept = await home.copy(LATEST_KEY);
    expect(kept).toMatchObject({ madeAt: NOW });
    home.ms = other.ms = NOW * 1000 + 61_000;
    other.panel = LIMITED;
    await other.ask();
    expect(await home.copy(LATEST_KEY)).toEqual(kept);
    // The rest is over, and the other page's read is good.
    home.ms = other.ms = NOW * 1000 + 122_000;
    other.panel = lines("post two");
    await other.ask();
    home.panel = LIMITED;
    expect((await home.ask()).body).toContain("post two");
    expect(asked(home)).toEqual([true, false]);
  });
});

describe("given a Page's one address (OVT-0016)", () => {
  const ABOUT = pageAnswer([textItem(p(WORDS))], { slug: "about", slot: null, title: "About it" });

  it("then a Page's twin names the Page's own path as canonical, also from a Copy", async () => {
    const w = world({ slug: true });
    w.page = found(ABOUT);
    expect((await w.ask()).headers["link"]).toBe('<https://example.com/pages/about>; rel="canonical"');
    w.page = failed("transport");
    const copied = await w.ask();
    expect([copied.status, copied.headers["link"]]).toEqual([200, '<https://example.com/pages/about>; rel="canonical"']);
  });

  it("then the home Page read at its own path names /, and / always names itself", async () => {
    const w = world({ slug: true });
    w.page = found(pageAnswer([textItem(p(WORDS))], { slot: "home" }));
    expect((await w.ask()).headers["link"]).toBe('<https://example.com/>; rel="canonical"');
    const home = world();
    expect((await home.ask()).headers["link"]).toBe('<https://example.com/>; rel="canonical"');
    home.page = refused("not_found");
    expect((await home.ask()).headers["link"]).toBe('<https://example.com/>; rel="canonical"');
  });

  it("then a Page that was never published, was unpublished or can't be shown names nothing", async () => {
    const w = world({ slug: true });
    w.page = refused("not_found");
    expect(await w.ask()).toMatchObject({ status: 404, headers: {} });
    w.page = failed("transport");
    const gone = await w.ask();
    expect([gone.status, gone.headers["link"]]).toEqual([503, undefined]);
    expect(gone.body).not.toContain(WORDS);
  });
});
