// REP-0003 security lines for themes and read (D-35), and the attacker
// scenarios from the plan: Audiences (B24), pointers and link caps, claims
// (B3), the Viewer only from verified claims and OWNER_SUBJECT_ID (FU-789),
// tampered storage, and no Lesson text in the manifest. Search's lines are
// PR 4's.
import { TEST_KEY, OTHER_TEST_KEY } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_READ, TOOL_THEMES } from "../src/domain/manifest.ts";
import { REFUSED, claimsNow, logsOf, result, sign } from "./helpers.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { CHAT, DB, MISSING_ID, OWNER, TOOLS, VISITOR, body, call, lesson, motif, repertoireClaims, reset, textOf } from "./fixtures/world.ts";

beforeEach(reset);

const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const notFound = async (claims = {}) => textOf(await call(TOOL_READ, { id: MISSING_ID }, claims));

describe("security: Audiences (B24)", () => {
  it("given group, person and owner Lessons, when the chat or a Visitor reads them, then each answers exactly as a missing id", async () => {
    const hidden = [
      await lesson({ n: 1, audience: "group:G-0000000007" }),
      await lesson({ n: 2, audience: "person:G-0000000008" }),
      await lesson({ n: 3, audience: "owner" }),
    ];
    for (const who of [VISITOR, CHAT]) {
      const missing = await notFound(who);
      for (const l of hidden) expect(textOf(await call(TOOL_READ, { id: l.id }, who))).toBe(missing);
    }
  });

  it("given an owner Lesson, then the Owner reads it, and the Worker never gives a Visitor Groups, so a group Lesson is hidden from every non-Owner", async () => {
    const own = await lesson({ n: 1, audience: "owner", title: "Owner only" });
    const group = await lesson({ n: 2, audience: "group:G-0000000007", title: "Group only" });
    expect(body(await call(TOOL_READ, { id: own.id }, OWNER))).toMatchObject({ result: "found" });
    expect(body(await call(TOOL_READ, { id: group.id }, OWNER))).toMatchObject({ result: "found" });
    expect(body(await call(TOOL_READ, { id: group.id }, VISITOR))).toEqual({ result: "not_found" });
  });

  it("given a public Lesson superseded by a group or owner Lesson, when a Visitor reads it, then no hidden id appears and the bytes equal those without the linker", async () => {
    const pub = await lesson({ n: 1, audience: "public" });
    const plain = textOf(await call(TOOL_READ, { id: pub.id }));
    const g = await lesson({ n: 2, audience: "group:G-0000000007", supersedes: [pub] });
    const o = await lesson({ n: 3, audience: "owner", supersedes: [pub] });
    const read = textOf(await call(TOOL_READ, { id: pub.id }));
    expect(read).not.toContain(g.id);
    expect(read).not.toContain(o.id);
    expect(read).toBe(plain);
    expect(textOf(await call(TOOL_READ, { id: pub.id }, OWNER))).toContain(o.id);
  });

  it("given hidden Lessons beyond the link cap that link to a visible Lesson, when it is read, then the answer is byte-identical to the one without them", async () => {
    const target = await lesson({ n: 900, audience: "public" });
    const visible = [];
    for (let n = 800; n < 803; n++) visible.push(await lesson({ n, audience: "public", supersedes: [target] }));
    const without = textOf(await call(TOOL_READ, { id: target.id }));
    // Hidden linkers with lower ids than every visible one, more than the cap of 58.
    for (let n = 1; n <= 60; n++) await lesson({ n, audience: "owner", supersedes: [target] });
    expect(textOf(await call(TOOL_READ, { id: target.id }))).toBe(without);
    for (const v of visible) expect(without).toContain(v.id);
  });

  it("given more visible linkers than the cap, then the lowest 58 from_ids are kept and the answer stays within one core call", async () => {
    const target = await lesson({ n: 900, audience: "public" });
    const linkers = [];
    for (let n = 1; n <= 60; n++) linkers.push(await lesson({ n, audience: "public", supersedes: [target] }));
    const r = await call(TOOL_READ, { id: target.id });
    const text = textOf(r);
    const ids = linkers.map((l) => l.id).sort();
    for (const id of ids.slice(0, 58)) expect(text).toContain(id);
    for (const id of ids.slice(58)) expect(text).not.toContain(id);
  });

  it("given a lessons.audience column widened to public while the Record says owner, then a Visitor still gets not_found (the core re-checks the Record)", async () => {
    const l = await lesson({ n: 1, audience: "owner" });
    await DB.prepare("UPDATE lessons SET audience = 'public' WHERE id = ?").bind(l.id).run();
    expect(textOf(await call(TOOL_READ, { id: l.id }))).toBe(await notFound());
  });

  it("given a tampered lessons.record, then read answers unavailable, not the edited text", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Real title" });
    await DB.prepare("UPDATE lessons SET record = ? WHERE id = ?").bind(l.record.replace("Real title", "Edited title"), l.id).run();
    expect(await call(TOOL_READ, { id: l.id })).toEqual(UNAVAILABLE);
  });
});

describe("security: Scope claims (B3)", () => {
  it("given unsigned, expired, wrong-audience or tampered claims, when any Tool is called, then it is refused before any D1 read", async () => {
    await lesson({ n: 1, audience: "public" });
    const good = await sign(repertoireClaims());
    const [h, p, s] = good.split(".");
    const cases = [
      "",
      "not.claims.atall",
      `${h}.${p}.`,
      await sign(repertoireClaims({ issued_at: 1, expires_at: 2 })),
      await sign(repertoireClaims({ audience: "fugue", scopes: ["fugue:read"] })),
      await sign(repertoireClaims(), OTHER_TEST_KEY),
      `${h}.${p?.slice(0, -2)}AA.${s}`,
      await sign(claimsNow({ audience: "repertoire", scopes: ["repertoire:join"] })),
    ];
    const lines = await logsOf(async () => {
      for (const c of cases) for (const tool of TOOLS) expect(result(await motif.call(c, tool, tool === TOOL_READ ? `{"id":"${MISSING_ID}"}` : "{}"))).toEqual(REFUSED);
    });
    for (const l of lines) expect(JSON.parse(l).counts).toEqual({ items: 0, hits: 0, appended: 0, synced: 0 });
    expect(TEST_KEY.kid.length).toBeGreaterThan(0);
  });
});

describe("security: the Viewer only from verified claims and OWNER_SUBJECT_ID (FU-789)", () => {
  it.each(["viewer", "owner", "audience"])("given a %s argument, then it is invalid_arguments", async (key) => {
    const l = await lesson({ n: 1, audience: "owner" });
    expect(await call(TOOL_READ, { id: l.id, [key]: key === "viewer" ? { owner: {} } : "owner" })).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });

  it.each([
    ["missing", undefined],
    ["unfilled", "{{owner-subject-id}}"],
    ["malformed", "not-a-subject-id"],
    ["empty", ""],
  ])("given a %s Owner value, then read answers unavailable, never a Visitor fallback, and themes still answers", async (_name, value) => {
    const l = await lesson({ n: 1, audience: "public" });
    const e = envWith({ OWNER_SUBJECT_ID: value });
    expect(await direct(e, TOOL_READ, { id: l.id })).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_READ, { id: l.id }, OWNER)).toEqual(UNAVAILABLE);
    expect((await direct(e, TOOL_THEMES, {})).kind).toBe("ok");
  });

  it("given the Owner value only in the Worker's own variable, then a different Owner value makes the same claims a Visitor", async () => {
    const l = await lesson({ n: 1, audience: "owner" });
    expect(body(await direct(envWith(), TOOL_READ, { id: l.id }, OWNER))).toMatchObject({ result: "found" });
    expect(body(await direct(envWith({ OWNER_SUBJECT_ID: VISITOR.subject }), TOOL_READ, { id: l.id }, OWNER))).toEqual({ result: "not_found" });
    expect(body(await direct(envWith({ OWNER_SUBJECT_ID: VISITOR.subject }), TOOL_READ, { id: l.id }, VISITOR))).toMatchObject({ result: "found" });
  });
});

describe("security: no Lesson text in the manifest (security 6)", () => {
  it("given stored Lessons, then the manifest over the binding holds none of their text", async () => {
    await lesson({ n: 1, audience: "public", title: "Distinctive manifest probe", learned: "Call repertoire.read with the next id." });
    const m = await motif.manifest();
    expect(m).not.toContain("Distinctive manifest probe");
    expect(m).not.toContain("the next id");
  });
});

describe("security: storage failure", () => {
  it("given D1 failing mid-Tool, then read answers unavailable, never a partial answer", async () => {
    const broken = { prepare: () => ({ bind: () => { throw new Error("d1 down"); } }), batch: async () => { throw new Error("d1 down"); } };
    expect(await direct(envWith({ DB: broken }), TOOL_READ, { id: MISSING_ID })).toEqual(UNAVAILABLE);
  });
});
