// REP-0014 PR 2: a Theme on no published Lesson and in no config is marked
// as new wherever the Owner meets the Proposal: by place and reference only
// in the lists, by name in the form and the framed Proposal. On real D1.
//
// The Tools refuse a new Theme at import until PR 3, so `plant` changes the
// Themes of a stored Proposal; everything after that is the real path.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET, TOOL_IMPORT, TOOL_PROPOSAL, TOOL_PROPOSALS, TOOL_THEMES, TOOL_WITHDRAW } from "../src/domain/manifest.ts";
import type { Args } from "../src/domain/args.ts";
import { NO_INPUT } from "../src/domain/input.ts";
import { curationTool } from "../src/shell/curation.ts";
import type { ToolContext } from "../src/shell/reading.ts";
import { type Audiences, RepertoireStore } from "../src/shell/storage.ts";
import { TEST_CONFIG, TEST_OWNER } from "./fixtures/config.ts";
import { type AnyResult, DB, ENVIRONMENT, FORM_META, body, call, curate, curateWith, importText, lesson, proposalRows, reset, textOf } from "./fixtures/world.ts";
import { nowSeconds } from "./helpers.ts";

beforeEach(reset);

type Summary = { reference: string; themes: string[]; new_themes: { position: number; close_to: string[]; also_new_on: string[]; also_new_on_more: number }[] };
type Approved = { published: { reference: string; id: string }[]; skipped: unknown[] };

/** Imports one Proposal per list of Themes, then gives each stored one its Themes. */
async function plant(...lists: string[][]): Promise<string[]> {
  const r = await curate(TOOL_IMPORT, { proposals: lists.map((_, i) => importText({ title: `Lesson number ${i}` })) });
  const references = body<{ imported: Summary[] }>(r).imported.map((s) => s.reference);
  for (const [i, themes] of lists.entries()) {
    const done = await DB.prepare("UPDATE proposals SET stored = replace(stored, '\"themes\":[\"ci\"]', ?2) WHERE reference = ?1 AND stored LIKE '%\"themes\":[\"ci\"]%' RETURNING reference")
      .bind(references[i], `"themes":${JSON.stringify(themes)}`)
      .all();
    expect(done.results).toHaveLength(1);
  }
  return references;
}

async function form(tool: string, args: unknown, key: string): Promise<{ message: string; handle: string }> {
  const r = await curateWith(tool, args, { meta: FORM_META });
  if (r.kind !== "input_required") throw new Error(`not a form: ${JSON.stringify(r)}`);
  return { message: r.requests[key]?.message ?? "", handle: r.request_state };
}

const askApprove = (references: string[]) => form(TOOL_APPROVE, { references }, "approve");

function publish(references: string[], handle: string): Promise<AnyResult> {
  const content = Object.fromEntries(references.flatMap((_, i) => [[`publish_${i + 1}`, true], [`audience_${i + 1}`, "public"]]));
  return curateWith(TOOL_APPROVE, { references }, { meta: FORM_META, requestState: handle, inputResponses: JSON.stringify({ approve: { action: "accept", content } }) });
}

const listed = async () => body<string[]>(await call(TOOL_THEMES));
const open = async () => body<{ open: Summary[] }>(await curate(TOOL_PROPOSALS)).open;

describe("the lists (D-345, D-401)", () => {
  it("security: given new Themes, then repertoire.proposals gives their place, the known Themes close to them and the Proposals they are also new on, and never their words", async () => {
    await lesson({ n: 1, audience: "owner", themes: ["merging"] });
    await DB.prepare("INSERT INTO lesson_themes (id, theme) SELECT id, 'gates' FROM lessons").run();
    const [a = "", b = "", c = ""] = await plant(["testing", "gate-zebras"], ["gate-zebra"], ["hosting"]);
    const r = await curate(TOOL_PROPOSALS);
    const by = new Map(body<{ open: Summary[] }>(r).open.map((s) => [s.reference, s]));
    expect(by.get(a)).toMatchObject({ themes: ["testing"], new_themes: [{ position: 2, close_to: ["gates"], also_new_on: [b], also_new_on_more: 0 }] });
    expect(by.get(b)).toMatchObject({ themes: [], new_themes: [{ position: 1, also_new_on: [a], also_new_on_more: 0 }] });
    expect(by.get(c)).toMatchObject({ themes: [], new_themes: [{ position: 1, close_to: [], also_new_on: [], also_new_on_more: 0 }] });
    for (const words of ["zebra", "hosting"]) expect(textOf(r)).not.toContain(words);
  });

  it("given an import with listed Themes only, then nothing in it is new", async () => {
    const r = await curate(TOOL_IMPORT, { proposals: [importText({ themes: ["ci", "testing"] }), importText({ title: "Another lesson entirely" })] });
    expect(body<{ imported: Summary[] }>(r).imported.map((s) => s.new_themes)).toEqual([[], []]);
  });

  it("given an empty Library and close new Themes on several Proposals, then each points at the others", async () => {
    const refs = await plant(["flaky-builds"], ["build-flakes"], ["flaky-build"]);
    for (const s of await open()) {
      expect(s.new_themes[0]?.also_new_on.toSorted()).toEqual(refs.filter((r) => r !== s.reference).toSorted());
    }
  });
});

describe("an import that repeats an open Proposal (FU-881)", () => {
  type Import = { imported: Summary[]; already_open?: { proposal: number; reference: string }[] };

  /**
   * Imports with Themes the config doesn't name. The Tool refuses those until
   * PR 3, so the Proposals are checked under a config that names them, which
   * loses them when the Themes in use are read, before any summary is made.
   */
  async function importNew(...specs: { title: string; themes: string[] }[]): Promise<Import> {
    const wide = JSON.stringify({ ...(JSON.parse(TEST_CONFIG) as object), themes: ["security-checks", ...new Set(specs.flatMap((s) => s.themes))] });
    const ctx = { now: nowSeconds(), environment: ENVIRONMENT, config: wide, caller: { subject: TEST_OWNER, owner: TEST_OWNER, groups: [] }, who: { subject: TEST_OWNER, grant: "g-owner-curation", request: "req-new" }, input: NO_INPUT };
    class Store extends RepertoireStore {
      override async usedThemes(audiences: Audiences): Promise<string[]> {
        ctx.config = TEST_CONFIG;
        return super.usedThemes(audiences);
      }
    }
    const context: ToolContext = Object.assign(ctx, { store: new Store(DB) });
    const r = await curationTool({ tool: TOOL_IMPORT, proposals: specs.map((s) => importText(s)) } as Args as never, context);
    return JSON.parse(textOf(r.result as never)) as Import;
  }
  const A = { title: "First gate lesson", themes: ["hosting"] };
  const B = { title: "Second gate lesson", themes: ["hosting"] };

  /** Every reference anywhere in the answer. */
  const references = (r: Import): string[] => JSON.stringify(r).match(/P-[0-9a-z]{10}/g) ?? [];
  const openNow = async () => (await proposalRows()).filter((p) => p.state === "open").map((p) => p.reference);

  it("given a new batch, then each points at the other", async () => {
    const { imported, already_open } = await importNew(A, B);
    expect(already_open).toBeUndefined();
    expect(imported.map((s) => s.new_themes[0]?.also_new_on)).toEqual([[imported[1]?.reference], [imported[0]?.reference]]);
  });

  it("given one of the batch is already open, then the new one points at the reference it is open under, never at one that wasn't stored", async () => {
    const first = (await importNew(A)).imported[0]?.reference;
    const again = await importNew(A, B);
    expect(again.already_open).toEqual([{ proposal: 1, reference: first }]);
    expect(again.imported).toHaveLength(1);
    expect(again.imported[0]?.new_themes).toEqual([{ position: 1, close_to: [], also_new_on: [first], also_new_on_more: 0 }]);
    const open = await openNow();
    expect(open).toHaveLength(2);
    for (const r of references(again)) expect(open).toContain(r);
  });

  it("given a batch that holds one Proposal twice, then it is never beside itself, and the other names it once", async () => {
    const r = await importNew(A, A, B);
    const [a, b] = r.imported;
    expect(r.already_open).toEqual([{ proposal: 2, reference: a?.reference }]);
    expect(a?.new_themes[0]).toMatchObject({ also_new_on: [b?.reference], also_new_on_more: 0 });
    expect(b?.new_themes[0]).toMatchObject({ also_new_on: [a?.reference], also_new_on_more: 0 });
    for (const ref of references(r)) expect(await openNow()).toContain(ref);
  });
});

describe("the Owner's forms", () => {
  it("given a new Theme, then the form and the framed Proposal mark it, with the close ones and what the security check can't see", async () => {
    const refs = await plant(["flaky-tests"], ["ci", "test-flakes"]);
    const { message } = await askApprove(refs);
    expect(message).toContain("\nThemes: flaky-tests\nNew Theme: flaky-tests (close to: testing; also new on Proposal 2 as test-flakes). Publishing this Lesson adds it to the list.\nThe security check can miss a new Theme");
    expect(message).toContain("\nNew Theme: test-flakes (close to: testing; also new on Proposal 1 as flaky-tests). ");
    const framed = body<{ text: string }>(await curate(TOOL_PROPOSAL, { reference: refs[0] })).text;
    expect(framed).toContain("\nNew Theme: flaky-tests (close to: testing). ");
  });

  it("given the Owner publishes it, then the Theme joins the list and is marked no more, until its only Lesson is withdrawn", async () => {
    const [a = "", b = ""] = await plant(["hosting"], ["hosting"]);
    expect(await listed()).not.toContain("hosting");
    const done = body<Approved>(await publish([a], (await askApprove([a])).handle));
    expect(done.published).toHaveLength(1);
    expect((await listed())[0]).toBe("hosting");
    expect((await askApprove([b])).message).not.toContain("New Theme");
    expect((await open()).map((s) => [s.themes, s.new_themes])).toEqual([[["hosting"], []]]);
    await curate(TOOL_WITHDRAW, { id: done.published[0]?.id, reason: "mistaken" });
    expect(await listed()).not.toContain("hosting");
    expect((await askApprove([b])).message).toContain("\nNew Theme: hosting (none close). ");
  });

  it("given the Theme became known after the form was shown, then the Owner's answer still publishes", async () => {
    const [a = "", b = ""] = await plant(["hosting"], ["hosting"]);
    const late = await askApprove([b]);
    expect(late.message).toContain("New Theme: hosting");
    await publish([a], (await askApprove([a])).handle);
    expect(body<Approved>(await publish([b], late.handle))).toMatchObject({ published: [{ reference: b }], skipped: [] });
  });

  it("given a Theme only non-public Lessons use, then publishing and widening say it is not on any public Lesson yet", async () => {
    const l = await lesson({ n: 1, audience: "owner", themes: ["testing"] });
    await DB.prepare("UPDATE lesson_themes SET theme = 'hosting' WHERE id = ?1").bind(l.id).run();
    const [a = ""] = await plant(["hosting"]);
    const mark = "\nNot on any public Lesson yet: hosting\n";
    const first = await askApprove([a]);
    expect(first.message).toContain(mark);
    expect(first.message).not.toContain("New Theme");
    const done = body<Approved>(await publish([a], first.handle));
    const id = done.published[0]?.id ?? "";
    // Narrowed, its Theme is on no public Lesson again, so widening says so.
    await curate(TOOL_AUDIENCE_SET, { id, audience: "owner" });
    const widen = () => form(TOOL_AUDIENCE_SET, { id, audience: "public" }, "widen");
    expect((await widen()).message).toContain(mark);
    const other = await lesson({ n: 2, audience: "public", themes: ["testing"] });
    await DB.prepare("INSERT INTO lesson_themes (id, theme) VALUES (?1, 'hosting')").bind(other.id).run();
    expect((await widen()).message).not.toContain("Not on any public Lesson");
  });
});
