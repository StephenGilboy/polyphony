// REP-0004 PR 4 (D-420, D-465): what the Owner's agents see of what they
// handed in, over every project and Grant. Over the real service binding.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_DECLINE, TOOL_IMPORT, TOOL_MY_PROPOSALS, TOOL_PROPOSE } from "../src/domain/manifest.ts";
import { MY_PROPOSALS_PAGE, NONE_HANDED_IN } from "../src/domain/propose.ts";
import type { D1Database } from "../src/shell/storage.ts";
import { TEST_VISITOR } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { type Answer, configWith, dayRow, lessonOf } from "./fixtures/hand-in.ts";
import { AGENT_GRANT, DB, type ImportSpec, agentClaims, body, call, callLogged, curate, handIn, importText, lesson, logMark, logSince, proposalRows, reset, textOf } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

type Row = { reference: string; proposed: string; source: { source: string; label?: string }; state: string; decline_reason?: string; this_connection: boolean };
type List = { proposals: Row[]; more: number; note?: string };

const mine = async (claims = {}): Promise<List> => body<List>(await call(TOOL_MY_PROPOSALS, {}, agentClaims(claims)));
const references = (l: List) => l.proposals.map((p) => p.reference);

/** Hands `spec` in with this Source label, over the real binding. */
async function propose(spec: ImportSpec, label = "Example project", claims = {}): Promise<string> {
  const text = JSON.stringify({ ...(JSON.parse(importText(spec)) as object), source_label: label });
  const { proposal } = body<Answer>(await call(TOOL_PROPOSE, { proposal: text }, agentClaims(claims)));
  if (proposal === null) throw new Error("not taken");
  return proposal;
}

describe("given Lessons that the Owner's agents handed in", () => {
  it("lists each by reference, day, Source label and state, and nothing else", async () => {
    const reference = await propose(lessonOf(1));
    const today = new Date().toISOString().slice(0, 10);
    expect(await mine()).toEqual({ proposals: [{ reference, proposed: today, source: { source: "known", label: "Example project" }, state: "open", this_connection: true }], more: 0 });
  });

  it("lists the newest first: by day, and within a day the last handed in first", async () => {
    const third = await handIn(lessonOf(1), 1, "2026-12-21");
    const last = await handIn(lessonOf(2), 2, "2026-12-19");
    const second = await handIn(lessonOf(3), 3, "2026-12-21");
    const first = await handIn(lessonOf(4), 4, "2026-12-22");
    expect(references(await mine())).toEqual([first, second, third, last]);
  });

  it("gives one page and how many more there are, at the page's size and one past it", async () => {
    const all: string[] = [];
    for (let i = 0; i < MY_PROPOSALS_PAGE; i++) all.unshift(await handIn(lessonOf(i), i));
    expect(await mine()).toMatchObject({ more: 0 });
    expect(references(await mine())).toEqual(all);
    for (let i = 0; i < 3; i++) all.unshift(await handIn(lessonOf(100 + i), 100 + i));
    const page = await mine();
    expect(page.more).toBe(3);
    expect(references(page)).toEqual(all.slice(0, MY_PROPOSALS_PAGE));
  });

  it("is over all the Owner's Grants, and marks those of the calling one (D-420)", async () => {
    const before = await propose(lessonOf(1), undefined, { grant: "g-last-week" });
    const now = await propose(lessonOf(2));
    const marks = (l: List) => Object.fromEntries(l.proposals.map((p) => [p.reference, p.this_connection]));
    expect(marks(await mine())).toEqual({ [before]: false, [now]: true });
    expect(marks(await mine({ grant: "g-last-week" }))).toEqual({ [before]: true, [now]: false });
    expect(marks(await mine({ grant: "g-next-week" }))).toEqual({ [before]: false, [now]: false });
  });

  it("says why one was turned down, and leaves the reason out of the others", async () => {
    const [open, wrong] = [await handIn(lessonOf(1), 1), await handIn(lessonOf(2), 2)];
    await curate(TOOL_DECLINE, { reference: wrong, reason: "wrong" });
    const rows = (await mine()).proposals;
    expect(rows).toMatchObject([{ reference: wrong, state: "declined", decline_reason: "wrong" }, { reference: open, state: "open" }]);
    expect(rows[1]).not.toHaveProperty("decline_reason");
  });

  it("given one whose text was deleted, then it shows its reference, day and reason, and no Source label", async () => {
    const reference = await handIn(lessonOf(1), 1, "2026-12-21");
    await curate(TOOL_DECLINE, { reference, reason: "not_shareable" });
    expect(await mine()).toEqual({ proposals: [{ reference, proposed: "2026-12-21", source: { source: "deleted" }, state: "declined", decline_reason: "not_shareable", this_connection: true }], more: 0 });
  });

  it("leaves the Owner's imports out, of the list and of the count (D-420)", async () => {
    await curate(TOOL_IMPORT, { proposals: [importText(lessonOf(1))] });
    expect(await mine()).toEqual({ proposals: [], more: 0, note: NONE_HANDED_IN });
    const reference = await handIn(lessonOf(2));
    expect(await mine()).toMatchObject({ proposals: [{ reference }], more: 0 });
  });

  it("still lists them where the Library config has no caps, so that nothing can be handed in", async () => {
    const reference = await handIn(lessonOf(1));
    const r = await direct(envWith({ REPERTOIRE_CONFIG: configWith(null) }), TOOL_MY_PROPOSALS, {}, agentClaims());
    expect(references(body<List>(r))).toEqual([reference]);
  });
});

describe("given nothing handed in", () => {
  it("says so", async () => {
    expect(await mine()).toEqual({ proposals: [], more: 0, note: NONE_HANDED_IN });
  });
});

describe("security: the agents' own list crosses projects, so it gives no words of a Proposal", () => {
  it("never a title, text, review note, Theme, link or Grant", async () => {
    await propose({ title: "Marmalade title", learned: "Marmalade learned.", applies: "when marmalade applies", happened: "Marmalade happened.", themes: ["marmalade"], evidence: [{ link: "https://marmalade.example.com/a" }] });
    const text = textOf(await call(TOOL_MY_PROPOSALS, {}, agentClaims()));
    expect(text).not.toMatch(/marmalade|worth a look/i);
    expect(text).not.toContain(AGENT_GRANT);
  });

  it("calls a Source label that is on no Lesson yet new, without its words, until its Lesson is published (D-450)", async () => {
    const reference = await propose(lessonOf(1), "Marmalade works");
    const r = await call(TOOL_MY_PROPOSALS, {}, agentClaims());
    expect(body<List>(r).proposals).toMatchObject([{ reference, source: { source: "new" } }]);
    expect(textOf(r)).not.toContain("Marmalade");
    await lesson({ n: 1, audience: "owner", label: "Marmalade works" });
    expect((await mine()).proposals).toMatchObject([{ reference, source: { source: "known", label: "Marmalade works" } }]);
  });

  it("is logged as counts alone, writes nothing and counts no try", async () => {
    await handIn(lessonOf(1));
    const [rows, mark] = [await proposalRows(), await logMark()];
    const { lines } = await callLogged(TOOL_MY_PROPOSALS, {}, agentClaims());
    expect(lines.map((l) => JSON.parse(l) as object)).toMatchObject([{ outcome: "ok", tool: TOOL_MY_PROPOSALS, reason: null, counts: { items: 1, hits: 0, appended: 0, synced: 0 } }]);
    for (const l of lines) expect(l).not.toMatch(/P-[0-9a-z]{10}|Example project/);
    expect(await proposalRows()).toEqual(rows);
    expect(await logSince(mark)).toEqual([]);
    expect(await dayRow()).toBeNull();
  });

  it("given a row whose stored text was altered, then it is unavailable, never a partial list", async () => {
    await handIn(lessonOf(1), 1);
    await handIn(lessonOf(2), 2);
    await DB.prepare("UPDATE proposals SET stored = '{}' WHERE rowid = (SELECT min(rowid) FROM proposals)").run();
    expect(await call(TOOL_MY_PROPOSALS, {}, agentClaims())).toMatchObject({ kind: "err", code: "unavailable" });
  });
});

describe("security: who may ask for the list", () => {
  /** A D1 binding that fails the test on any use. */
  const TRAP = {
    prepare() {
      throw new Error("storage was read");
    },
    batch() {
      throw new Error("storage was read");
    },
  } as unknown as D1Database;
  const HIDDEN = { kind: "err", code: "not_found", message: "not found" };

  it("given claims for a Subject that is not the Owner, with repertoire:propose, then it is refused before anything is read", async () => {
    const lines = await logsOf(async () => {
      expect(await direct(envWith({ DB: TRAP }), TOOL_MY_PROPOSALS, {}, agentClaims({ subject: TEST_VISITOR }))).toEqual(REFUSED);
    });
    expect(lines.map((l) => JSON.parse(l) as object)).toMatchObject([{ outcome: "refused", reason: "not_owner" }]);
  });

  it.each(["repertoire:read", "repertoire:shelf", "repertoire:curate"])("given the Owner's Grant with %s and not repertoire:propose, then it is a Tool the caller can't see (B23)", async (scope) => {
    expect(await direct(envWith({ DB: TRAP }), TOOL_MY_PROPOSALS, {}, agentClaims({ scopes: [scope] }))).toEqual(HIDDEN);
  });

  it.each([undefined, "closed", "open "])("given REPERTOIRE_PROPOSE is %j, then a call by name is refused as a Tool that isn't there (D-465)", async (value) => {
    expect(await direct(envWith({ DB: TRAP, REPERTOIRE_PROPOSE: value }), TOOL_MY_PROPOSALS, {}, agentClaims())).toEqual(HIDDEN);
  });

  it.each([{ grant: "g-other" }, { after: "P-0000000001" }, { state: "open" }])("given an argument, %j, then it is invalid_arguments: the Grant comes from the claims alone", async (args) => {
    expect(await call(TOOL_MY_PROPOSALS, args, agentClaims())).toMatchObject({ kind: "err", code: "invalid_arguments" });
  });
});
