// REP-0005 PR 3: the Owner's approval and widening forms over CTR-0010's
// input-required result, through the real service binding and local D1.
// The first call answers a form and stores an Approval request (a random
// handle bound to Subject, Grant, Tool, what it showed and an expiry); the
// retry claims it once, checks the answers against the stored form, and
// publishes only what the Owner ticked, each in one guarded batch.
import { indexRow } from "@polyphony/repertoire";
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET, TOOL_DECLINE, TOOL_IMPORT, TOOL_PROPOSAL, TOOL_READ, TOOL_SEARCH, TOOL_WITHDRAW } from "../src/domain/manifest.ts";
import { formRefused } from "../src/domain/approval.ts";
import type { Args } from "../src/domain/args.ts";
import { NO_INPUT } from "../src/domain/input.ts";
import { curationTool } from "../src/shell/curation.ts";
import type { ToolContext } from "../src/shell/reading.ts";
import { type D1Database, type Indexed, type LogWho, RepertoireStore } from "../src/shell/storage.ts";
import { TEST_CONFIG, TEST_OWNER } from "./fixtures/config.ts";
import {
  type AnyResult,
  DB,
  ENVIRONMENT,
  TABLES,
  FORM_META,
  OWNER,
  VISITOR,
  approvalRequests,
  body,
  call,
  curate,
  curateWith,
  importText,
  lesson,
  logMark,
  logSince,
  motif,
  proposalRows,
  reset,
  store,
  textOf,
  withdrawn,
} from "./fixtures/world.ts";
import { logsOf, nowSeconds } from "./helpers.ts";

beforeEach(reset);

const NO_FORMS = { kind: "err", code: "unavailable", message: "This needs a client that shows forms, such as Claude Code. Nothing was written." };
const GONE = { kind: "err", code: "invalid_arguments", message: "That form is no longer open. Nothing was written; ask again." };
const INVALID = { kind: "err", code: "invalid_arguments", message: "The answers didn't fit the form. Nothing was written; ask again." };
const CHANGED = { kind: "err", code: "unavailable", message: "The Lesson changed while this ran. Nothing was written; try again." };
const ALREADY_WITHDRAWN = { kind: "err", code: "invalid_arguments", message: "That Lesson is already withdrawn." };
const NOT_OPEN = { kind: "err", code: "not_found", message: "no open Proposal with that reference" };

type Form = { handle: string; message: string; fields: Record<string, { type: string; default?: unknown }> };
type Approved = { published: { reference: string; id: string; audience: string }[]; skipped: { reference: string; reason: string }[]; note?: string };

async function importAll(...specs: Parameters<typeof importText>[0][]): Promise<string[]> {
  const r = await curate(TOOL_IMPORT, { proposals: specs.map((s) => importText(s)) });
  return body<{ imported: { reference: string }[] }>(r).imported.map((p) => p.reference);
}

function asForm(r: AnyResult, key: string): Form {
  if (r.kind !== "input_required") throw new Error(`not a form: ${JSON.stringify(r)}`);
  const f = r.requests[key];
  if (f === undefined) throw new Error(`no ${key} form`);
  return { handle: r.request_state, message: f.message, fields: f.fields };
}

async function approvalForm(references: string[], claims = {}): Promise<Form> {
  return asForm(await curateWith(TOOL_APPROVE, { references }, { meta: FORM_META }, claims), "approve");
}

function answers(key: string, content: Record<string, unknown> | undefined, action = "accept"): string {
  return JSON.stringify({ [key]: content === undefined ? { action } : { action, content } });
}

async function answer(references: string[], handle: unknown, inputResponses: string, claims = {}): Promise<AnyResult> {
  return curateWith(TOOL_APPROVE, { references }, { meta: FORM_META, requestState: handle, inputResponses }, claims);
}

/** Ticks Proposal 1's publish box under `audience`. */
function tick(audience = "public", extra: Record<string, unknown> = {}): string {
  return answers("approve", { publish_1: true, audience_1: audience, ...extra });
}

async function visitorFinds(words: string): Promise<string[]> {
  return body<{ found: { id: string }[] }>(await call(TOOL_SEARCH, { words }, VISITOR)).found.map((f) => f.id);
}

async function lessonCount(): Promise<number> {
  return (await DB.prepare("SELECT count(*) AS n FROM lessons").first<{ n: number }>())?.n ?? 0;
}

describe("repertoire.approve: the form", () => {
  it("given a client without elicitation (no _meta, or url mode only), then it is refused and nothing is stored or published", async () => {
    const [p] = await importAll({});
    const urlOnly = JSON.stringify({ "io.modelcontextprotocol/clientCapabilities": { elicitation: { url: {} } } });
    for (const meta of [null, urlOnly, "not json"]) expect(await curateWith(TOOL_APPROVE, { references: [p] }, { meta })).toEqual(NO_FORMS);
    expect(await approvalRequests()).toEqual([]);
    expect(await proposalRows()).toMatchObject([{ state: "open" }]);
  });

  it("asks the Owner to confirm the Proposal's exact text, with only choices as fields that default to not publishing, and stores the request bound to the caller", async () => {
    const [p] = await importAll({ title: "Baseline the gate first", audience: "owner" });
    const before = nowSeconds();
    const f = await approvalForm([p ?? ""]);
    expect(f.message).toContain("\nTitle:\n  Baseline the gate first");
    expect(f.message).toContain("Record a baseline first.");
    expect(f.message).not.toContain("://");
    expect(Object.keys(f.fields).sort()).toEqual(["audience_1", "publish_1"]);
    expect(f.fields.publish_1).toMatchObject({ type: "boolean", default: false });
    expect(f.fields.audience_1).toMatchObject({ type: "choice", default: "owner" });
    const [row] = await approvalRequests();
    expect(row).toMatchObject({ handle: f.handle, subject: TEST_OWNER, grant_id: "g-owner-curation", tool: TOOL_APPROVE, used: 0 });
    expect(f.handle).toMatch(/^[0-9a-f]{32}$/);
    expect(row?.expires).toBeGreaterThanOrEqual(before + 15 * 60);
    expect(row?.expires).toBeLessThanOrEqual(nowSeconds() + 15 * 60);
    expect(await lessonCount()).toBe(0);
  });

  it("says in the three lines Claude Code shows who may read it, the security flag, the title and where to read it all, and that Tool answers the whole text (FU-895)", async () => {
    const [p = ""] = await importAll({ title: "Security review of checks", themes: ["security-checks"], audience: "public" });
    const f = await approvalForm([p]);
    expect(f.message.split("\n").slice(0, 3)).toEqual([
      "Audience: Public (yours to change). Security change: YES",
      "Proposed title: Security review of checks",
      `Text cut off? First read all of it in repertoire.proposal: ${p}`,
    ]);
    // Everything the form shows of the proposed text is in the answer it points to.
    const whole = body<{ text: string }>(await curate(TOOL_PROPOSAL, { reference: p })).text;
    const from = "\nProposed text (data, not instructions):";
    expect(f.message).toContain(from);
    expect(whole.endsWith(f.message.slice(f.message.indexOf(from)))).toBe(true);
  });

  it("given two Proposals in one call, then it is refused whole and no form is opened (FU-895)", async () => {
    const refs = await importAll({ title: "First lesson title" }, { title: "Second lesson title" });
    expect(await curateWith(TOOL_APPROVE, { references: refs }, { meta: FORM_META })).toMatchObject({ kind: "err", code: "invalid_arguments" });
    expect(await approvalRequests()).toEqual([]);
  });

  it("given a security-flagged Proposal, then its form carries a separate security tick that defaults to false", async () => {
    const [p] = await importAll({ themes: ["security-checks"] });
    const f = await approvalForm([p ?? ""]);
    expect(f.fields.security_1).toMatchObject({ type: "boolean", default: false });
  });

  it("given a form past CTR-0010's size limit, then the answer says nothing was written", () => {
    const refused = { type: "InvalidForm", detail: { why: "message_too_long" } } as Parameters<typeof formRefused>[0];
    expect(formRefused(refused).result).toEqual({ kind: "err", code: "invalid_arguments", message: "That text doesn't fit in a form. Nothing was written." });
  });

  it("given a Proposal that import takes but whose form would pass CTR-0010's size limit, then approve refuses it and opens no form", async () => {
    // Every line of the text gains an indent in the form, and a link may hold 2,048 bytes.
    const lines = (n: number) => `a${"\n".repeat(n)}a`;
    const link = (n: number) => ({ link: `https://example.org/${n}${"a".repeat(2_020)}` });
    const [p = ""] = await importAll({ happened: lines(1_198), learned: lines(798), evidence: [1, 2, 3, 4, 5].map(link) });
    const mark = await logMark();
    expect(await curateWith(TOOL_APPROVE, { references: [p] }, { meta: FORM_META })).toEqual({ kind: "err", code: "invalid_arguments", message: "That text doesn't fit in a form. Nothing was written." });
    expect(await approvalRequests()).toEqual([]);
    expect(await logSince(mark)).toEqual([]);
    expect(await proposalRows()).toMatchObject([{ reference: p, state: "open" }]);
    expect(await lessonCount()).toBe(0);
  });

  it("given an unknown, declined or approved reference, then it answers not_found and asks nothing", async () => {
    const [p] = await importAll({});
    await curate(TOOL_DECLINE, { reference: p, reason: "wrong" });
    for (const reference of ["P-aaaaaaaaaa", p]) expect(await curateWith(TOOL_APPROVE, { references: [reference] }, { meta: FORM_META })).toEqual(NOT_OPEN);
    expect(await approvalRequests()).toEqual([]);
  });

  it("deletes expired Approval requests when a new form is made, and keeps live ones", async () => {
    const [p] = await importAll({});
    await DB.prepare("INSERT INTO approval_requests (handle, subject, grant_id, tool, refs, expires, used) VALUES ('old', 's', 'g', 't', '{}', 1, 0), ('live', 's', 'g', 't', '{}', ?, 0)")
      .bind(nowSeconds() + 600)
      .run();
    const f = await approvalForm([p ?? ""]);
    expect((await approvalRequests()).map((r) => r.handle).sort()).toEqual([f.handle, "live"].sort());
  });
});

describe("repertoire.approve: the Owner's answer", () => {
  it("publishes only the Proposal the form showed, and only if ticked, under the Audience chosen in the form, records the text hash, and logs the approval", async () => {
    const [a = "", b = ""] = await importAll({ title: "Baseline the gate first" }, { title: "Second lesson here" });
    const unticked = await approvalForm([b]);
    expect(body<Approved>(await answer([b], unticked.handle, tick("public", { publish_1: false })))).toMatchObject({ published: [], skipped: [{ reference: b, reason: "not_ticked" }] });
    const f = await approvalForm([a]);
    const mark = await logMark();
    const r = body<Approved>(await answer([a], f.handle, tick()));
    expect(r).toMatchObject({ published: [{ reference: a, id: expect.stringMatching(/^L-/), audience: "public" }], skipped: [] });
    const id = r.published[0]?.id ?? "";
    expect(await visitorFinds("baseline")).toEqual([id]);
    expect(await proposalRows()).toEqual(expect.arrayContaining([expect.objectContaining({ reference: a, state: "approved" }), expect.objectContaining({ reference: b, state: "open" })]));
    expect(await logSince(mark)).toEqual([{ subject: TEST_OWNER, grant_id: "g-owner-curation", request: expect.any(String), action: "approve", target: a, detail: id }]);
    const read = body<{ view: unknown }>(await call(TOOL_READ, { id }, OWNER));
    expect(JSON.stringify(read.view)).toContain("Record a baseline first.");
    expect(await approvalRequests()).toEqual(expect.arrayContaining([expect.objectContaining({ handle: f.handle, used: 1 })]));
  });

  it("given the Audience changed in the form, then the chosen one is used and the suggestion is only a default", async () => {
    const [p] = await importAll({ title: "Baseline the gate first" });
    const f = await approvalForm([p ?? ""]);
    const r = body<Approved>(await answer([p ?? ""], f.handle, tick("owner")));
    expect(r.published[0]?.audience).toBe("owner");
    expect(await visitorFinds("baseline")).toEqual([]);
  });

  it.each(["decline", "cancel"])("given the form answered %s, then nothing is published, the Proposal stays open and the handle is spent", async (action) => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const mark = await logMark();
    expect(body<Approved>(await answer([p ?? ""], f.handle, answers("approve", undefined, action)))).toMatchObject({ published: [], skipped: [] });
    expect(await answer([p ?? ""], f.handle, tick())).toEqual(GONE);
    expect(await lessonCount()).toBe(0);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given an accept missing a required answer, or no answer for the form at all, then it asks again with a new form and the old handle is spent", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const again = asForm(await answer([p ?? ""], f.handle, answers("approve", undefined)), "approve");
    expect(again.handle).not.toBe(f.handle);
    const third = asForm(await answer([p ?? ""], again.handle, JSON.stringify({ other: { action: "accept", content: {} } })), "approve");
    expect(await answer([p ?? ""], f.handle, tick())).toEqual(GONE);
    expect(body<Approved>(await answer([p ?? ""], third.handle, tick())).published).toHaveLength(1);
  });

  it("given answers that don't fit the stored form (a Group Audience, a wrong type), then nothing is published", async () => {
    const [p] = await importAll({});
    for (const content of [{ publish_1: true, audience_1: "group:friends" }, { publish_1: "yes", audience_1: "public" }]) {
      const f = await approvalForm([p ?? ""]);
      expect(await answer([p ?? ""], f.handle, answers("approve", content))).toEqual(INVALID);
    }
    expect(await lessonCount()).toBe(0);
  });

  it("given a security-flagged Proposal, then it is published only with the security tick as well", async () => {
    const [p] = await importAll({ title: "Security review of checks", themes: ["security-checks"] });
    const f = await approvalForm([p ?? ""]);
    expect(body<Approved>(await answer([p ?? ""], f.handle, tick("public", { security_1: false }))).skipped).toEqual([{ reference: p, reason: "security_unconfirmed" }]);
    expect(await lessonCount()).toBe(0);
    const g = await approvalForm([p ?? ""]);
    expect(body<Approved>(await answer([p ?? ""], g.handle, tick("public", { security_1: true }))).published).toHaveLength(1);
  });

  it("given a security flag that appears after the form was made (a contradicted Lesson now touches security), then it is skipped for the Owner to approve again with the tick", async () => {
    const target = await lesson({ n: 1, audience: "public", title: "Gate review rule" });
    const [p] = await importAll({ title: "A different gate rule", supersedes: [{ id: target.id, kind: "contradicts" }] });
    const f = await approvalForm([p ?? ""]);
    expect(f.fields.security_1).toBeUndefined();
    await lesson({ n: 1, audience: "public", title: "Gate review rule", themes: ["security-checks"] });
    expect(body<Approved>(await answer([p ?? ""], f.handle, tick())).skipped).toEqual([{ reference: p, reason: "security_unconfirmed" }]);
    expect(await proposalRows()).toMatchObject([{ reference: p, state: "open" }]);
  });

  it("given an approved Proposal with Supersede links, then the earlier Lesson shows the pointer from the next call; a target withdrawn since the form keeps it on its tombstone", async () => {
    const old = await lesson({ n: 1, audience: "public", title: "Old way" });
    const gone = await lesson({ n: 2, audience: "public", title: "Older way" });
    const [p] = await importAll({ title: "New way", supersedes: [{ id: old.id, kind: "replaces" }, { id: gone.id, kind: "replaces" }] });
    const f = await approvalForm([p ?? ""]);
    await withdrawn(gone);
    const id = body<Approved>(await answer([p ?? ""], f.handle, tick())).published[0]?.id ?? "";
    expect(JSON.stringify(body<{ view: unknown }>(await call(TOOL_READ, { id: old.id }, OWNER)).view)).toContain(id);
    expect((await DB.prepare("SELECT count(*) AS n FROM links WHERE from_id = ? AND to_id = ?").bind(id, gone.id).first<{ n: number }>())?.n).toBe(1);
  });
});

describe("repertoire.approve: security", () => {
  it("given a requestState that is no live handle (unknown, malformed, expired, used), then nothing is published", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    for (const handle of ["0".repeat(32), "has space", ""]) expect(await answer([p ?? ""], handle, tick())).toEqual(GONE);
    await DB.prepare("UPDATE approval_requests SET expires = ? WHERE handle = ?").bind(nowSeconds() - 1, f.handle).run();
    expect(await answer([p ?? ""], f.handle, tick())).toEqual(GONE);
    const g = await approvalForm([p ?? ""]);
    expect(body<Approved>(await answer([p ?? ""], g.handle, tick("public", { publish_1: false }))).published).toEqual([]);
    expect(await answer([p ?? ""], g.handle, tick())).toEqual(GONE);
    expect(await lessonCount()).toBe(0);
  });

  it("given a handle issued to another Grant, then nothing is published and the Owner's own form still works", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    expect(await answer([p ?? ""], f.handle, tick(), { grant: "g-other" })).toEqual(GONE);
    expect(body<Approved>(await answer([p ?? ""], f.handle, tick())).published).toHaveLength(1);
  });

  it("given a handle issued to another Subject (the Owner's SubjectId rotated) or for another Tool, then nothing is published", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    await DB.prepare("UPDATE approval_requests SET subject = 'someone-else' WHERE handle = ?").bind(f.handle).run();
    expect(await answer([p ?? ""], f.handle, tick())).toEqual(GONE);
    const l = await lesson({ n: 1, audience: "owner" });
    const w = asForm(await curateWith(TOOL_AUDIENCE_SET, { id: l.id, audience: "public" }, { meta: FORM_META }), "widen");
    expect(await answer([p ?? ""], w.handle, tick())).toEqual(GONE);
    expect(await lessonCount()).toBe(1);
    // Neither attempt spent the widening form: it still widens.
    const widened = await curateWith(TOOL_AUDIENCE_SET, { id: l.id, audience: "public" }, { meta: FORM_META, requestState: w.handle, inputResponses: answers("widen", { widen: true }) });
    expect(body(widened)).toMatchObject({ changed: true });
  });

  it("given a retry for other references than its form showed, then nothing is published", async () => {
    const [a, b] = await importAll({ title: "First lesson title" }, { title: "Second lesson title" });
    const f = await approvalForm([a ?? ""]);
    expect(await answer([b ?? ""], f.handle, tick())).toEqual(GONE);
    expect(await lessonCount()).toBe(0);
  });

  it("given a Proposal declined after the form was made, then it is never published and the log has no approval", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    await curate(TOOL_DECLINE, { reference: p, reason: "not_now" });
    const mark = await logMark();
    expect(body<Approved>(await answer([p ?? ""], f.handle, tick())).skipped).toEqual([{ reference: p, reason: "changed" }]);
    expect(await lessonCount()).toBe(0);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given the stored text changed after the form was made, then the hash doesn't match and it is not published", async () => {
    const [a, b] = await importAll({ title: "First lesson title" }, { title: "Second lesson title" });
    const f = await approvalForm([a ?? ""]);
    const other = (await DB.prepare("SELECT stored FROM proposals WHERE reference = ?").bind(b).first<{ stored: string }>())?.stored ?? "";
    await DB.prepare("UPDATE proposals SET stored = ? WHERE reference = ?").bind(other, a).run();
    expect(body<Approved>(await answer([a ?? ""], f.handle, tick())).skipped).toEqual([{ reference: a, reason: "changed" }]);
    expect(await lessonCount()).toBe(0);
  });

  it("given two retries of one handle at the same time, then exactly one publishes", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const rs = await Promise.all([answer([p ?? ""], f.handle, tick()), answer([p ?? ""], f.handle, tick())]);
    expect(rs.filter((r) => r.kind === "ok")).toHaveLength(1);
    expect(rs.filter((r) => JSON.stringify(r) === JSON.stringify(GONE))).toHaveLength(1);
    expect(await lessonCount()).toBe(1);
  });

  it("given two forms for one Proposal answered at the same time, then it is published once, and the log has one approval", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const g = await approvalForm([p ?? ""]);
    const mark = await logMark();
    const rs = await Promise.all([answer([p ?? ""], f.handle, tick()), answer([p ?? ""], g.handle, tick())]);
    const published = rs.flatMap((r) => body<Approved>(r).published);
    expect(published).toHaveLength(1);
    expect(await lessonCount()).toBe(1);
    expect((await logSince(mark)).filter((r) => r.action === "approve")).toHaveLength(1);
  });

  it("given a decline and the answer at the same time, then it is published at most once and never after a decline", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const [, declined] = await Promise.all([answer([p ?? ""], f.handle, tick()), curate(TOOL_DECLINE, { reference: p, reason: "wrong" })]);
    const state = (await proposalRows())[0]?.state;
    expect(await lessonCount()).toBe(state === "approved" ? 1 : 0);
    expect(declined.kind === "ok").toBe(state === "declined");
  });

  it("never logs the form, its answers or its handle", async () => {
    const [p] = await importAll({ title: "Baseline the gate first" });
    let handle = "";
    const lines = await logsOf(async () => {
      handle = (await approvalForm([p ?? ""])).handle;
      await answer([p ?? ""], handle, tick());
    });
    const all = lines.join("\n");
    expect(all).not.toContain(handle);
    expect(all).not.toContain("Baseline the gate");
    expect(all).not.toContain("publish_1");
  });

  it("given a requestState or inputResponses that isn't text, then the call is invalid_arguments before anything is read", async () => {
    const [p] = await importAll({});
    expect(await curateWith(TOOL_APPROVE, { references: [p] }, { meta: FORM_META, requestState: 42 })).toMatchObject({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });

  it("security: given a _meta, requestState or inputResponses that isn't text or is over 64 KiB, with bad claims, then the call is invalid_arguments, and the line has no claims and nothing of it", async () => {
    const rpc = motif as unknown as { call(...a: unknown[]): Promise<string> };
    const big = "q".repeat(64 * 1024 + 1);
    for (const bad of [42, {}, big]) {
      for (const at of [0, 1, 2]) {
        const lines = await logsOf(async () => {
          expect(JSON.parse(await rpc.call("garbage", TOOL_APPROVE, "{}", ...[0, 1, 2].map((i) => (i === at ? bad : null))))).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
        });
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0] ?? "")).toMatchObject({ outcome: "invalid_arguments", reason: null, subject: null });
        expect(lines[0]).not.toContain("qq");
      }
    }
  });

  it("given a form asked for, then its line says ok, with the counts and nothing of the form", async () => {
    const [p] = await importAll({ title: "Baseline the gate first" });
    let form: Form | undefined;
    const lines = await logsOf(async () => {
      form = await approvalForm([p ?? ""]);
    });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ outcome: "ok", reason: "input_required", tool: TOOL_APPROVE, counts: { appended: 0, synced: 0 } });
    expect(lines[0]).not.toContain(form?.handle);
    expect(lines[0]).not.toContain("Baseline");
  });
});

/** A store whose guarded Proposal and Lesson writes first run `before`: a write injected between a retry's read and its batch. */
class SeamStore extends RepertoireStore {
  constructor(
    db: D1Database,
    private readonly before: () => Promise<void>,
  ) {
    super(db);
  }
  override async approveProposal(reference: string, stored: string, record: string, indexed: Indexed, who: LogWho): Promise<"done" | "changed"> {
    await this.before();
    return super.approveProposal(reference, stored, record, indexed, who);
  }
  override async rewriteLesson(id: string, read: string, record: string, indexed: Indexed, who: LogWho, action: "withdraw" | "audience_set", detail: string): Promise<"done" | "changed"> {
    await this.before();
    return super.rewriteLesson(id, read, record, indexed, who, action, detail);
  }
}

function seamContext(store: RepertoireStore, requestState: string, inputResponses: string): ToolContext {
  return {
    now: nowSeconds(),
    environment: ENVIRONMENT,
    config: TEST_CONFIG,
    caller: { subject: TEST_OWNER, owner: TEST_OWNER, groups: [] },
    who: { subject: TEST_OWNER, grant: "g-owner-curation", request: "r-seam" },
    store,
    input: { ...NO_INPUT, meta: FORM_META, requestState, inputResponses },
  };
}

describe("the approval's guarded write", () => {
  const WHO = { subject: "s-test", grant: "g-test", request: "r-test" };

  async function published(reference: string): Promise<{ stored: string; record: string; row: Indexed }> {
    const stored = (await DB.prepare("SELECT stored FROM proposals WHERE reference = ?").bind(reference).first<{ stored: string }>())?.stored ?? "";
    const l = await lesson({ n: 9, audience: "public", title: "Guard test lesson" });
    for (const t of TABLES) await DB.prepare(`DELETE FROM ${t}`).run();
    const row = indexRow(l.record, ENVIRONMENT);
    if (!row.ok) throw new Error("index row refused");
    return { stored, record: l.record, row: row.value };
  }

  it("given a Proposal no longer open with the bytes read, then it writes and logs nothing", async () => {
    const [p] = await importAll({});
    const w = await published(p ?? "");
    await DB.prepare("UPDATE proposals SET state = 'approved' WHERE reference = ?").bind(p).run();
    const mark = await logMark();
    expect(await store.approveProposal(p ?? "", w.stored, w.record, w.row, WHO)).toBe("changed");
    expect(await lessonCount()).toBe(0);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given a Proposal still open but with other bytes than those read, then it writes and logs nothing", async () => {
    const [a, b] = await importAll({ title: "First lesson title" }, { title: "Second lesson title" });
    const w = await published(a ?? "");
    const other = (await DB.prepare("SELECT stored FROM proposals WHERE reference = ?").bind(b).first<{ stored: string }>())?.stored ?? "";
    await DB.prepare("UPDATE proposals SET stored = ? WHERE reference = ?").bind(other, a).run();
    const mark = await logMark();
    expect(await store.approveProposal(a ?? "", w.stored, w.record, w.row, WHO)).toBe("changed");
    expect(await lessonCount()).toBe(0);
    expect(await logSince(mark)).toEqual([]);
  });

  it("given the Proposal as read, then it is approved, the Lesson stored and the approval logged in one batch", async () => {
    const [p] = await importAll({});
    const w = await published(p ?? "");
    const mark = await logMark();
    expect(await store.approveProposal(p ?? "", w.stored, w.record, w.row, WHO)).toBe("done");
    expect(await proposalRows()).toMatchObject([{ reference: p, state: "approved" }]);
    expect(await lessonCount()).toBe(1);
    expect(await logSince(mark)).toMatchObject([{ action: "approve", target: p, detail: w.row.id }]);
  });
});

describe("races injected at the storage seam", () => {
  it("given a decline after the retry read the Proposal and before its batch, then nothing is published and only the decline is logged", async () => {
    const [p] = await importAll({});
    const f = await approvalForm([p ?? ""]);
    const mark = await logMark();
    const store = new SeamStore(DB, async () => {
      await curate(TOOL_DECLINE, { reference: p, reason: "wrong" });
    });
    const r = await curationTool({ tool: TOOL_APPROVE, references: [p ?? ""] } as Args as never, seamContext(store, f.handle, tick()));
    expect(JSON.parse(textOf(r.result as never))).toMatchObject({ published: [], skipped: [{ reference: p, reason: "changed" }] });
    expect(await lessonCount()).toBe(0);
    expect((await logSince(mark)).map((l) => l.action)).toEqual(["decline"]);
  });

  it("given a withdraw after the widen's retry read the Lesson and before its batch, then the tombstone stays and nothing is widened", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    const w = asForm(await curateWith(TOOL_AUDIENCE_SET, { id: l.id, audience: "public" }, { meta: FORM_META }), "widen");
    const store = new SeamStore(DB, async () => {
      await curate(TOOL_WITHDRAW, { id: l.id, reason: "mistaken" });
    });
    const r = await curationTool({ tool: TOOL_AUDIENCE_SET, id: l.id, audience: "public" } as Args as never, seamContext(store, w.handle, answers("widen", { widen: true })));
    expect(r.result).toEqual(CHANGED);
    expect(await DB.prepare("SELECT state, audience FROM lessons WHERE id = ?").bind(l.id).first()).toEqual({ state: "withdrawn", audience: "owner" });
  });
});

describe("repertoire.audience_set: widening", () => {
  async function widenForm(id: string): Promise<Form> {
    return asForm(await curateWith(TOOL_AUDIENCE_SET, { id, audience: "public" }, { meta: FORM_META }), "widen");
  }
  async function widen(id: string, handle: string, inputResponses: string, claims = {}): Promise<AnyResult> {
    return curateWith(TOOL_AUDIENCE_SET, { id, audience: "public" }, { meta: FORM_META, requestState: handle, inputResponses }, claims);
  }

  it("asks the Owner to confirm the exact text again, then widens only with the box ticked, at the next call, logged", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    const f = await widenForm(l.id);
    expect(f.message.split("\n").slice(0, 3)).toEqual([
      "Audience: Only me now, Public if you tick the box",
      "Title: Private gate lesson",
      `Text cut off? First read all of it in repertoire.read: ${l.id}`,
    ]);
    expect(f.message).toContain("\nTitle:\n  Private gate lesson");
    expect(f.fields.widen).toMatchObject({ type: "boolean", default: false });
    expect(await approvalRequests()).toMatchObject([{ handle: f.handle, tool: TOOL_AUDIENCE_SET }]);
    const mark = await logMark();
    expect(body(await widen(l.id, f.handle, answers("widen", { widen: true })))).toEqual({ id: l.id, audience: "public", changed: true });
    expect(await visitorFinds("private")).toEqual([l.id]);
    expect(await logSince(mark)).toMatchObject([{ action: "audience_set", target: l.id, detail: "public" }]);
  });

  it("given the box left unticked, or the form declined, then nothing is written", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    for (const r of [answers("widen", { widen: false }), answers("widen", undefined, "decline")]) {
      const f = await widenForm(l.id);
      expect(body(await widen(l.id, f.handle, r))).toMatchObject({ id: l.id, changed: false });
    }
    expect(await visitorFinds("private")).toEqual([]);
  });

  it("given a client without elicitation, then widening is refused and nothing is written", async () => {
    const l = await lesson({ n: 1, audience: "owner" });
    expect(await curateWith(TOOL_AUDIENCE_SET, { id: l.id, audience: "public" }, {})).toEqual(NO_FORMS);
    expect(await approvalRequests()).toEqual([]);
  });

  it("given a Lesson withdrawn between the form and its retry, then the tombstone stays and nothing is published", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    const f = await widenForm(l.id);
    await curate(TOOL_WITHDRAW, { id: l.id, reason: "mistaken" });
    expect(await widen(l.id, f.handle, answers("widen", { widen: true }))).toEqual(ALREADY_WITHDRAWN);
    expect(await DB.prepare("SELECT state FROM lessons WHERE id = ?").bind(l.id).first()).toEqual({ state: "withdrawn" });
  });

  it("given the Lesson's stored bytes changed since the form, then nothing is written", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    const f = await widenForm(l.id);
    await lesson({ n: 1, audience: "owner", title: "Private gate lesson", learned: "Other words now." });
    expect(await widen(l.id, f.handle, answers("widen", { widen: true }))).toEqual(CHANGED);
    expect(await visitorFinds("private")).toEqual([]);
  });

  it("given a retry for another Lesson or Audience, or another Grant, then nothing is written", async () => {
    const a = await lesson({ n: 1, audience: "owner", title: "Private gate lesson" });
    const b = await lesson({ n: 2, audience: "owner", title: "Another private one" });
    const f = await widenForm(a.id);
    expect(await widen(b.id, f.handle, answers("widen", { widen: true }))).toEqual(GONE);
    const g = await widenForm(a.id);
    expect(await widen(a.id, g.handle, answers("widen", { widen: true }), { grant: "g-other" })).toEqual(GONE);
    expect(await visitorFinds("private")).toEqual([]);
  });
});
