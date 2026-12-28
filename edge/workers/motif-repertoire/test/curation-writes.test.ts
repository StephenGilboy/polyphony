// REP-0005 PR 2b: the Owner's decline, withdraw and audience_set (narrowing)
// over the real service binding and local D1. Every write is one guarded
// batch with its log row: a row that changed after it was read aborts the
// whole batch, so nothing is written and nothing is logged.
import { beforeEach, describe, expect, it } from "vitest";
import type { IndexRow } from "@polyphony/repertoire";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET, TOOL_DECLINE, TOOL_IMPORT, TOOL_PROPOSAL, TOOL_PROPOSALS, TOOL_SEARCH, TOOL_WITHDRAW } from "../src/domain/manifest.ts";
import { DB, MISSING_ID, VISITOR, body, call, curate, importText, lesson, logMark, logSince, proposalRows, reset, store, textOf, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

const NOT_OPEN = { kind: "err", code: "not_found", message: "no open Proposal with that reference" };
const NO_LESSON = { kind: "err", code: "not_found", message: "no Lesson with that id" };
const ALREADY_WITHDRAWN = { kind: "err", code: "invalid_arguments", message: "That Lesson is already withdrawn." };
const CHANGED = { kind: "err", code: "unavailable", message: "The Lesson changed while this ran. Nothing was written; try again." };
const WHO = { subject: "s-test", grant: "g-test", request: "r-test" };
const NO_FORMS = { kind: "err", code: "unavailable", message: "This needs a client that shows forms, such as Claude Code. Nothing was written." };

async function importOne(title = "Baseline the gate first"): Promise<string> {
  return body<{ imported: { reference: string }[] }>(await curate(TOOL_IMPORT, { proposals: [importText({ title })] })).imported[0]?.reference ?? "";
}

async function lessonRow(id: string): Promise<{ record: string; audience: string; state: string } | null> {
  return DB.prepare("SELECT record, audience, state FROM lessons WHERE id = ?").bind(id).first<{ record: string; audience: string; state: string }>();
}

async function visitorFinds(words: string): Promise<string[]> {
  return body<{ found: { id: string }[] }>(await call(TOOL_SEARCH, { words }, VISITOR)).found.map((f) => f.id);
}

async function searchRows(table: "lesson_search" | "lesson_search_public", id: string): Promise<number> {
  return (await DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE id = ?`).bind(id).first<{ n: number }>())?.n ?? 0;
}

describe("repertoire.decline", () => {
  it.each(["not_a_lesson", "duplicate", "not_shareable", "wrong", "not_now"])("closes an open Proposal with %s: it leaves the list and view, and the decline is logged with its reason", async (reason) => {
    const reference = await importOne();
    const mark = await logMark();
    expect(body(await curate(TOOL_DECLINE, { reference, reason }))).toEqual({ declined: reference, reason });
    expect(await proposalRows()).toMatchObject([{ reference, state: "declined" }]);
    expect((await DB.prepare("SELECT decline_reason FROM proposals WHERE reference = ?").bind(reference).first<{ decline_reason: string }>())?.decline_reason).toBe(reason);
    expect(await logSince(mark)).toEqual([{ subject: expect.any(String), grant_id: "g-owner-curation", request: expect.any(String), action: "decline", target: reference, detail: reason }]);
    expect(await curate(TOOL_PROPOSAL, { reference })).toEqual(NOT_OPEN);
    expect(textOf(await curate(TOOL_PROPOSALS, {}))).toBe('{"open":[],"note":"Nothing to review."}');
  });

  it("given an unknown, declined or approved reference, then it answers not_found \"no open Proposal with that reference\" and writes nothing", async () => {
    const declined = await importOne("First lesson title");
    await curate(TOOL_DECLINE, { reference: declined, reason: "wrong" });
    const approved = await importOne("Second lesson title");
    await DB.prepare("UPDATE proposals SET state = 'approved' WHERE reference = ?").bind(approved).run();
    const mark = await logMark();
    for (const reference of ["P-aaaaaaaaaa", declined, approved]) expect(await curate(TOOL_DECLINE, { reference, reason: "not_now" })).toEqual(NOT_OPEN);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given a reason outside D-345's set, then it is invalid_arguments and the Proposal stays open", async () => {
    const reference = await importOne();
    const mark = await logMark();
    expect(await curate(TOOL_DECLINE, { reference, reason: "boring" })).toMatchObject({ kind: "err", code: "invalid_arguments" });
    expect(await proposalRows()).toMatchObject([{ reference, state: "open" }]);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given two declines of one Proposal at the same time, then exactly one closes it and is logged; the other answers not_found", async () => {
    const reference = await importOne();
    const mark = await logMark();
    const answers = await Promise.all([curate(TOOL_DECLINE, { reference, reason: "wrong" }), curate(TOOL_DECLINE, { reference, reason: "not_now" })]);
    expect(answers.filter((a) => a.kind === "ok")).toHaveLength(1);
    expect(answers.filter((a) => a.kind !== "ok")).toEqual([NOT_OPEN]);
    expect(await logSince(mark)).toHaveLength(1);
  });

  it("security: given a Proposal changed after it was read (its state or its bytes), then the guarded batch writes nothing and logs nothing", async () => {
    const reference = await importOne();
    const [row] = await proposalRows();
    const stored = row?.stored ?? "";
    const mark = await logMark();
    await DB.prepare("UPDATE proposals SET state = 'approved' WHERE reference = ?").bind(reference).run();
    expect(await store.declineProposal(reference, stored, "wrong", null, WHO)).toBe("changed");
    await DB.prepare("UPDATE proposals SET state = 'open', stored = ' ' || stored WHERE reference = ?").bind(reference).run();
    expect(await store.declineProposal(reference, stored, "wrong", null, WHO)).toBe("changed");
    expect(await proposalRows()).toMatchObject([{ reference, state: "open" }]);
    expect(await logSince(mark)).toEqual([]);
  });
});

describe("repertoire.withdraw", () => {
  it("turns a published Lesson into a tombstone (D-344): out of both search tables at the next call, and logged with its reason", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Baseline the local gate" });
    expect(await visitorFinds("baseline")).toEqual([l.id]);
    const mark = await logMark();
    expect(body(await curate(TOOL_WITHDRAW, { id: l.id, reason: "mistaken" }))).toEqual({ withdrawn: l.id });
    expect(await lessonRow(l.id)).toMatchObject({ state: "withdrawn" });
    expect(await searchRows("lesson_search", l.id)).toBe(0);
    expect(await searchRows("lesson_search_public", l.id)).toBe(0);
    expect(await visitorFinds("baseline")).toEqual([]);
    expect(await logSince(mark)).toEqual([{ subject: expect.any(String), grant_id: "g-owner-curation", request: expect.any(String), action: "withdraw", target: l.id, detail: "mistaken" }]);
  });

  it("given a tombstone, then it answers that the Lesson is already withdrawn and writes nothing", async () => {
    const t = await withdrawn(await lesson({ n: 1, audience: "public" }));
    const mark = await logMark();
    expect(await curate(TOOL_WITHDRAW, { id: t.id, reason: "privacy" })).toEqual(ALREADY_WITHDRAWN);
    expect((await lessonRow(t.id))?.record).toBe(t.record);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given an unknown id, then it answers not_found \"no Lesson with that id\"", async () => {
    expect(await curate(TOOL_WITHDRAW, { id: MISSING_ID, reason: "privacy" })).toEqual(NO_LESSON);
  });

  it("given a reason outside the Withdrawal set, then it is invalid_arguments and the Lesson stays published", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    const mark = await logMark();
    expect(await curate(TOOL_WITHDRAW, { id: l.id, reason: "bored" })).toMatchObject({ kind: "err", code: "invalid_arguments" });
    expect((await lessonRow(l.id))?.record).toBe(l.record);
    expect(await logSince(mark)).toEqual([]);
  });
});

describe("repertoire.audience_set", () => {
  it("narrows a public Lesson to owner: it leaves public search at the next call, the Owner still finds it, and the change is logged", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Baseline the local gate" });
    const mark = await logMark();
    expect(body(await curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "owner" }))).toEqual({ id: l.id, audience: "owner", changed: true });
    expect(await lessonRow(l.id)).toMatchObject({ audience: "owner", state: "published" });
    expect(await visitorFinds("baseline")).toEqual([]);
    expect(await searchRows("lesson_search_public", l.id)).toBe(0);
    expect(await searchRows("lesson_search", l.id)).toBe(1);
    expect(await logSince(mark)).toEqual([{ subject: expect.any(String), grant_id: "g-owner-curation", request: expect.any(String), action: "audience_set", target: l.id, detail: "owner" }]);
  });

  it("given the Audience the Lesson already has, then it answers changed false and writes and logs nothing", async () => {
    const l = await lesson({ n: 1, audience: "owner" });
    const mark = await logMark();
    expect(body(await curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "owner" }))).toEqual({ id: l.id, audience: "owner", changed: false });
    expect((await lessonRow(l.id))?.record).toBe(l.record);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given a widening (owner to public) from a client that shows no forms, then it is refused and nothing is written (PR 3 builds the form)", async () => {
    const l = await lesson({ n: 1, audience: "owner" });
    const mark = await logMark();
    expect(await curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "public" })).toEqual(NO_FORMS);
    expect((await lessonRow(l.id))?.record).toBe(l.record);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given a tombstone, then it answers that the Lesson is already withdrawn; given an unknown id, not_found; given another Audience word, invalid_arguments", async () => {
    const t = await withdrawn(await lesson({ n: 1, audience: "public" }));
    const mark = await logMark();
    expect(await curate(TOOL_AUDIENCE_SET, { id: t.id, audience: "owner" })).toEqual(ALREADY_WITHDRAWN);
    expect(await curate(TOOL_AUDIENCE_SET, { id: MISSING_ID, audience: "owner" })).toEqual(NO_LESSON);
    const l = await lesson({ n: 2, audience: "public" });
    expect(await curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "group:friends" })).toMatchObject({ kind: "err", code: "invalid_arguments" });
    expect(await logSince(mark)).toEqual([]);
  });
});

describe("races on one Lesson", () => {
  it("given a withdraw and a narrowing at the same time, then the tombstone stays, and the log has a row for each write that happened and no other", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    const mark = await logMark();
    const answers = await Promise.all([curate(TOOL_WITHDRAW, { id: l.id, reason: "harmful" }), curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "owner" })]);
    for (const a of answers.filter((x) => x.kind !== "ok")) expect([CHANGED, ALREADY_WITHDRAWN]).toContainEqual(a);
    // Whichever committed first, a withdraw that answered ok left a tombstone no narrowing wrote over.
    if (answers[0]?.kind === "ok") expect(await lessonRow(l.id)).toMatchObject({ state: "withdrawn" });
    expect(await logSince(mark)).toHaveLength(answers.filter((a) => a.kind === "ok").length);
  });

  it("security: given a Lesson changed after it was read (withdrawn or narrowed), then the guarded write answers changed and writes and logs nothing", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    const t = await withdrawn(l);
    const mark = await logMark();
    // A narrowing built from the published bytes, arriving after the withdraw.
    expect(await store.rewriteLesson(l.id, l.record, l.record, { id: l.id, audience: "owner", state: "published", public: false, search_text: "x", themes: [], supersedes: [] }, WHO, "audience_set", "owner")).toBe("changed");
    expect((await lessonRow(l.id))?.record).toBe(t.record);
    expect(await logSince(mark)).toEqual([]);
  });
});

describe("security: the Lesson write guard checks both the state and the exact bytes", () => {
  const ownerRow = (id: string): IndexRow => ({ id, audience: "owner", state: "published", public: false, search_text: "x", themes: [], supersedes: [] });

  it("given a Lesson narrowed after it was read (still published, other bytes), then a write built from the stale bytes answers changed and writes and logs nothing", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    expect(body(await curate(TOOL_AUDIENCE_SET, { id: l.id, audience: "owner" }))).toMatchObject({ changed: true });
    const narrowed = (await lessonRow(l.id))?.record;
    const mark = await logMark();
    expect(await store.rewriteLesson(l.id, l.record, l.record, ownerRow(l.id), WHO, "withdraw", "mistaken")).toBe("changed");
    expect((await lessonRow(l.id))?.record).toBe(narrowed);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given a Lesson whose state is no longer published but whose bytes are those read, then the write answers changed and writes and logs nothing", async () => {
    const l = await lesson({ n: 1, audience: "public" });
    await DB.prepare("UPDATE lessons SET state = 'withdrawn' WHERE id = ?").bind(l.id).run();
    const mark = await logMark();
    expect(await store.rewriteLesson(l.id, l.record, l.record, ownerRow(l.id), WHO, "audience_set", "owner")).toBe("changed");
    expect(await lessonRow(l.id)).toMatchObject({ record: l.record, state: "withdrawn", audience: "public" });
    expect(await logSince(mark)).toEqual([]);
  });
});

describe("approve from a client that shows no forms", () => {
  it("is refused and writes nothing (approval.test.ts has the form)", async () => {
    const reference = await importOne();
    const mark = await logMark();
    expect(await curate(TOOL_APPROVE, { references: [reference] })).toEqual(NO_FORMS);
    expect(await proposalRows()).toMatchObject([{ reference, state: "open" }]);
    expect(await logSince(mark)).toEqual([]);
  });
});

