// ANT-0006 PR 2: who may call an Owner Tool (D-96, D-445, FU-788), and the
// Vocabulary's Tools, whose wording anyone can read (D-446). Through a real
// AntiphonMotif over local D1; a chosen environment runs in process.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { beforeEach, describe, expect, it } from "vitest";
import { antiphonManifest } from "../src/domain/manifest.ts";
import { isPublicTool, parseOwnerArgs } from "../src/domain/owner.ts";
import { antiphonDomain } from "../src/shell/domain.ts";
import { type Env, handleCall } from "../src/shell/motif.ts";
import { AntiphonStore, type D1Database } from "../src/shell/storage.ts";
import { TEST_OWNER } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { DB, OWNER, SAMPLE_VOCABULARY, antiphonClaims, body, call, reset } from "./fixtures/world.ts";
import { REFUSED, logsOf, received, result, sign } from "./helpers.ts";

type Field = { id: string; label: string; help?: string; options?: { label: string }[] };
type Doc = { categories: { id: string; label: string; closing: string; form: Field[] }[]; tags: unknown[] };
type Published = { path: string; old: string | null; new: string | null }[];

const NOT_FOUND = { kind: "err", code: "not_found", message: "not found" };
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const sample = () => JSON.parse(SAMPLE_VOCABULARY) as Doc;
const OWNER_TOOLS = antiphonManifest(CONTRACT_VERSION).tools.map((t) => t.name).filter((t) => !isPublicTool(t));

const read = async (args: unknown = {}) => body(await call("antiphon.vocabulary", args, OWNER));
const set = async (vocabulary: unknown, replaces: number) => body(await call("antiphon.vocabulary_set", { vocabulary, replaces }, OWNER));
const versions = async () => (await DB.prepare("SELECT revision FROM vocabulary_versions ORDER BY revision").bind().all<{ revision: number }>()).results.map((r) => r.revision);

beforeEach(() => reset());

describe("security: who may call an Owner Tool", () => {
  // Good arguments, so only the check on the caller can refuse. Claims for the
  // chat Subject with a Private Scope can't even be signed.
  const good: Record<string, unknown> = {
    "antiphon.inbox": {},
    "antiphon.message": { reference: "AN-0000000000001" },
    "antiphon.senders": {},
    "antiphon.triage_set": { reference: "AN-0000000000001", priority: "low" },
    "antiphon.state_set": { reference: "AN-0000000000001", state: "read" },
    "antiphon.sender_set": { reference: "AN-0000000000001", mark: "known" },
    "antiphon.vocabulary": {}, "antiphon.vocabulary_set": { vocabulary: { categories: [], tags: [] }, replaces: 1 },
  };

  it("covers every Tool that isn't public", () => {
    expect(OWNER_TOOLS.sort()).toEqual(Object.keys(good).sort());
  });

  it.each(OWNER_TOOLS)("refuses %s to another Subject with every Scope, to the chat Subject, and to the Owner without the Private Scopes", async (tool) => {
    expect(await call(tool, good[tool], { ...OWNER, subject: `${"P".repeat(42)}w` })).toEqual(REFUSED);
    // Without a Private Scope the Tool isn't there at all.
    for (const claims of [{ subject: "chat" }, { ...OWNER, scopes: ["antiphon:send"] }]) expect(await call(tool, good[tool], claims)).toEqual(NOT_FOUND);
    expect(await versions()).toEqual([1]);
    // The Owner gets past the check: an answer, or that there is no such Message.
    expect(await call(tool, good[tool], OWNER)).toMatchObject("reference" in (good[tool] as object) ? NOT_FOUND : { kind: "ok" });
  });

  it.each(OWNER_TOOLS)("refuses %s to everyone when no Owner is configured, or one that isn't a SubjectId, and says why only in the log", async (tool) => {
    for (const owner of [undefined, "", "chat", `${TEST_OWNER} `]) {
      const env = { ...envWith(), OWNER_SUBJECT_ID: owner } as Env;
      let r: unknown;
      const lines = await logsOf(async () => {
        r = await direct(env, tool, good[tool], OWNER);
      });
      expect(r).toEqual(REFUSED);
      expect((JSON.parse(lines[0] ?? "{}") as { reason: string }).reason).toMatch(/^(not-owner|owner-check:)/);
    }
  });

  it("refuses a caller who isn't the Owner before any D1 read", async () => {
    const db = { prepare: () => { throw new Error("read"); }, batch: () => { throw new Error("read"); } };
    const lines = await logsOf(() => direct(envWith({ db }), "antiphon.vocabulary", {}, { ...OWNER, subject: `${"P".repeat(42)}w` }));
    expect((JSON.parse(lines[0] ?? "{}") as { reason: string }).reason).toBe("not-owner");
  });

  it("given a Tool added to the manifest and listed nowhere else, refuses a Visitor who holds its Scope (FU-788)", async () => {
    let ran = 0;
    const domain = {
      ...antiphonDomain,
      manifest: (contract: string) => {
        const m = antiphonManifest(contract);
        return { ...m, tools: [...m.tools, { name: "antiphon.new_tool", description: "New.", input_schema: { type: "object" }, required_scope: "antiphon:send" }] };
      },
      runTool: async () => {
        ran++;
        return { result: { kind: "ok" as const, content: [] }, reason: null };
      },
    };
    const sent = received("antiphon.new_tool", "{}");
    expect(result(await handleCall(domain, envWith(), await sign(antiphonClaims(), sent), sent, () => undefined))).toEqual(REFUSED);
    expect(ran).toBe(0);
  });
});

describe("antiphon.vocabulary", () => {
  it("answers revision 0 and no Vocabulary when none is set", async () => {
    await reset(null);
    expect(await read()).toEqual({ revision: 0, vocabulary: null });
  });

  it("answers the current one, or an old revision, with when it was set and through which Grant", async () => {
    const next = { ...sample(), tags: [], categories: sample().categories.map((c) => ({ ...c, hints: [] })) };
    const before = Date.now();
    await set(next, 1);
    const now = await read();
    expect(now).toMatchObject({ revision: 2, grant: "owner-grant", vocabulary: next });
    expect(Math.abs(Date.parse(now.set as string) - before)).toBeLessThan(120_000);
    expect(await read({ revision: 1 })).toEqual({ revision: 1, set: "1970-01-01T00:00:00.000Z", grant: "seed", vocabulary: sample() });
  });

  it("answers not_found for a revision that isn't there, and refuses anything but a whole number from 1", async () => {
    expect(await call("antiphon.vocabulary", { revision: 2 }, OWNER)).toEqual(NOT_FOUND);
    for (const args of [{ revision: 0 }, { revision: 1.5 }, { revision: "1" }, { revision: null }, { revision: 1, x: 1 }, { x: 1 }]) {
      expect(await call("antiphon.vocabulary", args, OWNER), JSON.stringify(args)).toEqual(INVALID);
    }
  });
});

describe("antiphon.vocabulary_set", () => {
  it("sets the first Vocabulary over revision 0, and intake then answers it", async () => {
    await reset(null);
    const r = (await set(sample(), 0)) as { set: boolean; revision: number; published: Published };
    expect([r.set, r.revision]).toEqual([true, 1]);
    expect(r.published.every((p) => p.old === null && p.new !== null)).toBe(true);
    expect((await call("antiphon.intake", {})).kind).toBe("ok");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM write_guard").first<{ n: number }>())?.n).toBe(0);
  });

  it("answers each kind of public wording that changed, old and new; intake shows it, and setting the old revision takes it back (D-446)", async () => {
    const next = sample();
    const c = next.categories.find((c) => c.id === "commercial_licence") as Doc["categories"][number];
    const old = [c.label, c.closing, c.form[0]?.label, c.form[0]?.options?.[0]?.label, c.form[2]?.help];
    const marks = ["Marker label", "Marker closing.", "Marker field", "Marker option", "Marker help"];
    c.label = marks[0] as string;
    c.closing = marks[1] as string;
    (c.form[0] as { label: string }).label = marks[2] as string;
    const [option] = (c.form[0] as Field).options as { label: string }[];
    (option as { label: string }).label = marks[3] as string;
    (c.form[2] as { help: string }).help = marks[4] as string;

    const { published } = (await set(next, 1)) as { published: Published };
    expect(published.map((p) => [p.old, p.new]).sort()).toEqual(old.map((o, i) => [o, marks[i]]).sort());
    const shown = async () => JSON.stringify(await call("antiphon.intake", { category: "commercial_licence" }));
    for (const m of marks) expect(await shown()).toContain(m);

    const first = await read({ revision: 1 });
    expect(await set(first.vocabulary, 2)).toMatchObject({ set: true, revision: 3 });
    for (const m of marks) expect(await shown()).not.toContain(m);
  });

  it("refuses a document by path and rule, never a value from it, and stores nothing", async () => {
    const withClosing = (closing: string) => ({ ...sample(), categories: sample().categories.map((c, i) => (i === 0 ? { ...c, closing } : c)) });
    const many = { ...sample(), categories: Array.from({ length: 17 }, (_, i) => ({ ...sample().categories[0], id: `c${i}` })) };
    for (const [doc, path] of [
      [{ ...sample(), zq_route: "zq-secret" }, "$.zq_route"],
      [withClosing("zq-secret \u202e"), "$.categories[0].closing"],
      [withClosing("See https://zq-secret.example"), "$.categories[0].closing"],
      [many, "$.categories"],
    ] as const) {
      const r = await set(doc, 1);
      expect(r.set).toBe(false);
      const findings = r.findings as { path: string; rule: string }[];
      expect(findings.map((f) => f.path)).toContain(path);
      expect(findings.every((f) => Object.keys(f).sort().join() === "path,rule")).toBe(true);
      expect(JSON.stringify(r)).not.toContain("zq-secret");
    }
    expect(await versions()).toEqual([1]);
  });

  it("refuses arguments of any other shape", async () => {
    const vocabulary = sample();
    for (const args of [{}, { vocabulary }, { replaces: 1 }, { vocabulary, replaces: -1 }, { vocabulary, replaces: "1" }, { vocabulary: "{}", replaces: 1 }, { vocabulary: [], replaces: 1 }, { vocabulary: null, replaces: 1 }, { vocabulary, replaces: 1, grant: "x" }]) {
      expect(await call("antiphon.vocabulary_set", args, OWNER)).toEqual(INVALID);
    }
    expect(parseOwnerArgs("antiphon.other", "{}")).toEqual({ ok: false });
  });

  it("given a revision that isn't the current one, says changed with the current one and stores nothing", async () => {
    for (const replaces of [0, 2]) expect(await set(sample(), replaces)).toEqual({ set: false, refusal: "changed", revision: 1 });
    expect(await versions()).toEqual([1]);
  });

  it("given two sets at once over one revision, one lands and the other says changed", async () => {
    const other = { ...sample(), categories: sample().categories.slice(0, 1) };
    const answers = await Promise.all([set({ ...sample(), categories: sample().categories.slice(1) }, 1), set(other, 1)]);
    expect(answers.map((a) => a.set).sort()).toEqual([false, true]);
    expect(answers.find((a) => a.set === false)).toEqual({ set: false, refusal: "changed", revision: 2 });
    expect(await versions()).toEqual([1, 2]);
  });

  it("given another set landing between the read and the write, the guard rolls the whole batch back", async () => {
    const store = new AntiphonStore(DB as unknown as D1Database);
    const stale = { revision: 1, body: "{}", minute: 0, grant: "g" };
    await expect(store.addVocabulary(stale, [{ category: "late", revision: "0123456789abcdef" }])).rejects.toThrow("antiphon_changed");
    expect(await versions()).toEqual([1]);
    for (const t of ["vocabulary_forms WHERE category = 'late'", "write_guard"]) expect((await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n).toBe(0);
  });

  it("given what is already set, answers it is set and records nothing", async () => {
    await set(sample(), 1);
    const at = (await versions()).length;
    expect(await set(sample(), at)).toEqual({ set: true, revision: at, published: [] });
    expect((await versions()).length).toBe(at);
  });

  it("keeps the first revision that has each form, so an old Message's labels can be found", async () => {
    await reset(null);
    await set(sample(), 0);
    const next = sample();
    const [category] = next.categories as [Doc["categories"][number]];
    (category.form[0] as Field).label = "Reworded";
    await set(next, 1);
    const { results } = await DB.prepare("SELECT category, revision FROM vocabulary_forms ORDER BY category, revision").bind().all<{ category: string; revision: number }>();
    const first = category.id;
    expect(results.filter((r) => r.category === first).map((r) => r.revision)).toEqual([1, 2]);
    expect(results.filter((r) => r.category !== first).every((r) => r.revision === 1)).toBe(true);
  });

  it("given a current Vocabulary the core no longer reads, still replaces it and says the old wording couldn't be read", async () => {
    await reset("{}");
    expect(await set(sample(), 1)).toMatchObject({ set: true, revision: 2, before_unreadable: true });
  });

  it("given D1 failing, answers a fixed error and logs no Vocabulary text", async () => {
    const real = DB as unknown as D1Database;
    const db = { prepare: (sql: string) => real.prepare(sql), batch: async () => { throw new Error("zq-marker D1 down"); } };
    const doc = { ...sample(), categories: sample().categories.map((c) => ({ ...c, label: "zq-marker" })) };
    let r: unknown;
    const lines = await logsOf(async () => {
      r = await direct(envWith({ db }), "antiphon.vocabulary_set", { vocabulary: doc, replaces: 1 }, OWNER);
    });
    expect(r).toEqual({ kind: "err", code: "internal", message: "internal" });
    expect(lines).toHaveLength(1);
    expect(lines.join()).not.toContain("zq-marker");
  });

  it("never answers a SubjectId", async () => {
    const answers = [await set(sample(), 1), await read(), await set({}, 2), await set(sample(), 0)];
    expect(JSON.stringify(answers)).not.toContain(TEST_OWNER);
  });
});
