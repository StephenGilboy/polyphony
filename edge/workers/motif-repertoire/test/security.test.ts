// REP-0003 security lines for themes and read (D-35), and the attacker
// scenarios from the plan: Audiences (B24), pointers and link caps, claims
// (B3), the Viewer only from verified claims and OWNER_SUBJECT_ID (FU-789),
// tampered storage, and no Lesson text in the manifest; and search's (PR 4):
// count and order oracles, FTS syntax as words, tampered full-text rows.
import { TEST_KEY, OTHER_TEST_KEY } from "@polyphony/testkit/claims";
import type { ReceivedCall } from "@polyphony/counterpoint";
import { beforeEach, describe, expect, it } from "vitest";
import { CURATION_TOOLS, HAND_IN_TOOLS, TOOL_READ, TOOL_SEARCH, TOOL_THEMES } from "../src/domain/manifest.ts";
import { REFUSED, claimsNow, logsOf, received, send, sign } from "./helpers.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { CHAT, DB, MISSING_ID, OWNER, TOOLS, VISITOR, body, call, lesson, motif, proposal, repertoireClaims, reset, textOf, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const HIDDEN = { kind: "err", code: "not_found", message: "not found" };
const ARGS: Record<string, string> = { [TOOL_READ]: `{"id":"${MISSING_ID}"}`, [TOOL_SEARCH]: '{"words":"lesson"}' };
const search = async (words: string, claims = {}, themes?: string[]) => textOf(await call(TOOL_SEARCH, themes === undefined ? { words } : { words, themes }, claims));
const foundIds = (text: string) => (JSON.parse(text) as { found: { id: string }[] }).found.map((f) => f.id);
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
    const casesFor = async (sent: ReceivedCall) => {
      const [h, p, s] = (await sign(repertoireClaims(), sent)).split(".");
      return [
        "",
        "not.claims.atall",
        `${h}.${p}.`,
        await sign(repertoireClaims({ issued_at: 1, expires_at: 2 }), sent),
        await sign(repertoireClaims({ audience: "fugue", scopes: ["fugue:read"] }), { ...sent, tool: "fugue.latest" }),
        await sign(repertoireClaims(), sent, OTHER_TEST_KEY),
        `${h}.${p?.slice(0, -2)}AA.${s}`,
        await sign(claimsNow({ audience: "repertoire", scopes: ["repertoire:join"] }), sent),
      ];
    };
    const lines = await logsOf(async () => {
      // The last case's claims are valid: a curation Tool needs the Private repertoire:curate and what hands Lessons in the Private repertoire:propose, so Counterpoint hides it (not_found, REP-0005).
      for (const tool of TOOLS) {
        const sent = received(tool, ARGS[tool] ?? "{}");
        const cases = await casesFor(sent);
        for (const [i, c] of cases.entries()) expect(await send(motif, c, sent)).toEqual(i === cases.length - 1 && [...CURATION_TOOLS, ...HAND_IN_TOOLS].includes(tool) ? HIDDEN : REFUSED);
      }
    });
    for (const l of lines) expect(JSON.parse(l).counts).toEqual({ items: 0, hits: 0, appended: 0, synced: 0 });
    expect(TEST_KEY.kid.length).toBeGreaterThan(0);
  });
});

describe("security: the Viewer only from verified claims and OWNER_SUBJECT_ID (FU-789)", () => {
  it.each(["viewer", "owner", "audience"])("given a %s argument, then it is invalid_arguments", async (key) => {
    const l = await lesson({ n: 1, audience: "owner" });
    const value = key === "viewer" ? { owner: {} } : "owner";
    expect(await call(TOOL_READ, { id: l.id, [key]: value })).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
    expect(await call(TOOL_SEARCH, { words: "lesson", [key]: value })).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });

  it.each([
    ["missing", undefined],
    ["unfilled", "{{owner-subject-id}}"],
    ["malformed", "not-a-subject-id"],
    ["empty", ""],
  ])("given a %s Owner value, then read answers unavailable, never a Visitor fallback, and so does themes, which depends on who asks (REP-0014)", async (_name, value) => {
    const l = await lesson({ n: 1, audience: "public" });
    const e = envWith({ OWNER_SUBJECT_ID: value });
    expect(await direct(e, TOOL_READ, { id: l.id })).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_READ, { id: l.id }, OWNER)).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_SEARCH, { words: "lesson" })).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_SEARCH, { words: "lesson" }, OWNER)).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_THEMES, {})).toEqual(UNAVAILABLE);
    expect(await direct(e, TOOL_THEMES, {}, OWNER)).toEqual(UNAVAILABLE);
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
    expect(await direct(envWith({ DB: broken }), TOOL_SEARCH, { words: "lesson" })).toEqual(UNAVAILABLE);
    expect(await direct(envWith({ DB: broken }), TOOL_THEMES, {})).toEqual(UNAVAILABLE);
  });
});

describe("security: search Audiences and oracles (B24, drift 3)", () => {
  it("given group, person and owner Lessons, when the chat or a Visitor searches, then nothing matches and the bytes equal an empty Library's", async () => {
    const empty = await search("hiddenword");
    await lesson({ n: 1, audience: "group:G-0000000007", title: "Hiddenword group" });
    await lesson({ n: 2, audience: "person:G-0000000008", title: "Hiddenword person" });
    await lesson({ n: 3, audience: "owner", title: "Hiddenword owner" });
    for (const who of [VISITOR, CHAT]) expect(await search("hiddenword", who)).toBe(empty);
    expect(foundIds(await search("hiddenword", OWNER))).toHaveLength(3);
  });

  it("given more than 8 visible matches and hidden matches ranked above them, when the chat or a Visitor searches, then the page is the same Lessons in the same order, byte for byte", async () => {
    for (let n = 100; n < 112; n++) await lesson({ n, audience: "public", title: `Ranking probe ${n}`, learned: n % 3 === 0 ? "Ranking ranking." : "Plain words." });
    const before = { chat: await search("ranking", CHAT), visitor: await search("ranking", VISITOR), themed: await search("ranking", VISITOR, ["ci"]) };
    expect(foundIds(before.chat)).toHaveLength(8);
    // Hidden Lessons that would rank first, with lower ids than every visible one.
    for (let n = 1; n <= 20; n++) await lesson({ n, audience: n % 2 === 0 ? "owner" : "group:G-0000000007", title: "Ranking ranking ranking", learned: "Ranking ranking ranking." });
    expect(await search("ranking", CHAT)).toBe(before.chat);
    expect(await search("ranking", VISITOR)).toBe(before.visitor);
    expect(await search("ranking", VISITOR, ["ci"])).toBe(before.themed);
    expect(foundIds(await search("ranking", OWNER))).toHaveLength(8);
  });

  it("given a public Lesson superseded by hidden Lessons beyond the link caps, when found, then the answer is byte-identical to the one without them", async () => {
    const target = await lesson({ n: 900, audience: "public", title: "Linkcap target" });
    await lesson({ n: 800, audience: "public", title: "Visible linker", supersedes: [target] });
    const without = await search("linkcap");
    for (let n = 1; n <= 6; n++) await lesson({ n, audience: "owner", title: "Owner linker", supersedes: [target] });
    const after = await search("linkcap");
    expect(after).toBe(without);
    expect(await search("linkcap", OWNER)).not.toBe(without);
  });

  it("given a hit whose own supersede pointer names a hidden Lesson, then no hidden id appears in the page", async () => {
    const hidden = await lesson({ n: 1, audience: "owner", title: "Secret predecessor" });
    const pub = await lesson({ n: 2, audience: "public", title: "Pointer probe", supersedes: [hidden] });
    const page = await search("pointer");
    expect(foundIds(page)).toEqual([pub.id]);
    expect(page).not.toContain(hidden.id);
  });

  it("given a hit superseding a hidden Lesson, then the hidden Record is never loaded (the log counts only the hit)", async () => {
    const hidden = await lesson({ n: 1, audience: "owner", title: "Secret earlier" });
    await lesson({ n: 2, audience: "public", title: "Loadcount probe", supersedes: [hidden] });
    await lesson({ n: 3, audience: "group:G-0000000007", title: "Group later", supersedes: [hidden] });
    const lines = await logsOf(async () => {
      await call(TOOL_SEARCH, { words: "loadcount" });
    });
    expect(JSON.parse(lines[0] ?? "{}").counts).toEqual({ items: 1, hits: 1, appended: 0, synced: 0 });
  });

  it("given hidden Lessons that change the whole table's word statistics, when the chat searches, then the public ranking is computed from public rows only", async () => {
    // Two public Lessons that tie on "alpha beta" until hidden rows make "alpha" common.
    const a = await lesson({ n: 1, audience: "public", title: "Alpha alpha alpha beta", learned: "Same." });
    const b = await lesson({ n: 2, audience: "public", title: "Alpha beta beta beta", learned: "Same." });
    const before = await search("alpha beta", CHAT);
    expect(foundIds(before)).toEqual([a.id, b.id]);
    for (let n = 10; n < 40; n++) await lesson({ n, audience: "owner", title: "Alpha alpha", learned: "Same." });
    expect(await search("alpha beta", CHAT)).toBe(before);
    expect(await search("alpha beta", VISITOR)).toBe(await search("alpha beta", CHAT));
  });

  it("given hidden Lessons with every word, or closer than the visible ones, when the chat or a Visitor searches, then the close matches are byte for byte what they were without them (FU-894)", async () => {
    const words = "closeprobe ranking sideways";
    const empty = await search(words);
    const hide = async (from: number) => {
      for (let n = from; n < from + 10; n++) await lesson({ n, audience: n % 2 === 0 ? "owner" : "group:G-0000000007", title: "Closeprobe ranking sideways", learned: "Closeprobe ranking sideways." });
      for (let n = from + 10; n < from + 20; n++) await lesson({ n, audience: "person:G-0000000008", title: "Closeprobe ranking" });
    };
    await hide(1);
    for (const who of [CHAT, VISITOR]) expect(await search(words, who)).toBe(empty);
    for (let n = 100; n < 110; n++) await lesson({ n, audience: "public", title: `Closeprobe ranking ${n}`, learned: n % 3 === 0 ? "Ranking ranking." : "Plain words." });
    const before = { chat: await search(words, CHAT), visitor: await search(words, VISITOR), themed: await search(words, VISITOR, ["ci"]) };
    expect(foundIds(before.chat)).toHaveLength(8);
    await hide(30);
    expect(await search(words, CHAT)).toBe(before.chat);
    expect(await search(words, VISITOR)).toBe(before.visitor);
    expect(await search(words, VISITOR, ["ci"])).toBe(before.themed);
    // The Owner sees every Audience, so finds the ones with every word.
    expect(foundIds(await search(words, OWNER)).every((id) => !foundIds(before.chat).includes(id))).toBe(true);
  });

  it("given hidden Lessons that change the whole table's word statistics, when no Lesson has every word, then close matches are ranked from public rows only (FU-894)", async () => {
    const words = "aardvark bobcat cheetah zebra";
    const front = await lesson({ n: 1, audience: "public", title: "Aardvark bobcat" });
    const back = await lesson({ n: 2, audience: "public", title: "Bobcat cheetah" });
    await lesson({ n: 3, audience: "public", title: "Aardvark" });
    for (let n = 4; n < 10; n++) await lesson({ n, audience: "public", title: "Something else" });
    const before = { chat: await search(words, CHAT), visitor: await search(words, VISITOR) };
    expect(foundIds(before.chat).sort()).toEqual([front.id, back.id].sort());
    // Each step makes one end word common in the whole table, so ranking there would move one Lesson, then the other.
    for (const [from, count, title] of [[100, 30, "Cheetah"], [200, 60, "Aardvark"]] as const) {
      for (let n = from; n < from + count; n++) await lesson({ n, audience: "owner", title });
      expect(await search(words, CHAT), title).toBe(before.chat);
      expect(await search(words, VISITOR), title).toBe(before.visitor);
    }
  });

  it("given a stale public full-text row for an owner Lesson (a narrowing missed), then it never takes a slot, so the page stays full and the same", async () => {
    for (let n = 100; n < 110; n++) await lesson({ n, audience: "public", title: `Stale probe ${n}` });
    const before = await search("stale", CHAT);
    expect(foundIds(before)).toHaveLength(8);
    const o = await lesson({ n: 1, audience: "owner", title: "Stale stale stale stale" });
    const row = await DB.prepare("SELECT rowid AS r FROM lessons WHERE id = ?").bind(o.id).first<{ r: number }>();
    await DB.prepare("INSERT INTO lesson_search_public (rowid, id, text) VALUES (?, ?, 'Stale stale stale stale')").bind(row?.r, o.id).run();
    expect(await search("stale", CHAT)).toBe(before);
  });

  it("given a lessons.audience column widened to public while the Record says owner, then search never shows it (the core re-checks the Record)", async () => {
    const l = await lesson({ n: 1, audience: "owner", title: "Widened probe" });
    await DB.prepare("UPDATE lessons SET audience = 'public' WHERE id = ?").bind(l.id).run();
    expect(foundIds(await search("widened"))).toEqual([]);
  });
});

describe("security: search words are words, never query syntax", () => {
  it.each(['NEAR(gate deploy)', 'title:gate', 'gate*', '"gate', 'gate OR deploy', 'gate AND NOT deploy', "gate'); DROP TABLE lessons; --", '{text id}: gate', '^gate', 'gate + deploy'])(
    "given %s, then it is matched as plain words and nothing is broken",
    async (words) => {
      const both = await lesson({ n: 1, audience: "public", title: "Gate deploy near title or and not drop table lessons text id" });
      const r = await call(TOOL_SEARCH, { words });
      expect(r.kind, words).toBe("ok");
      expect(foundIds(textOf(r)).every((id) => id === both.id)).toBe(true);
      expect(foundIds(await search("gate"))).toEqual([both.id]);
    },
  );

  it.each(['NEAR(gate deploy) zebra', 'title:gate deploy* zebra', '"gate" AND NOT "deploy" zebra', "gate') OR (deploy; -- zebra", '{text id}: gate ^deploy zebra', 'gate" OR "deploy" OR "zebra'])(
    "given %s, which no Lesson has whole, then the close search reads it as plain words too (FU-894)",
    async (words) => {
      const both = await lesson({ n: 1, audience: "public", title: "Gate deploy" });
      await lesson({ n: 2, audience: "public", title: "Only the gate" });
      const r = await call(TOOL_SEARCH, { words });
      expect(r.kind, words).toBe("ok");
      expect(foundIds(textOf(r)), words).toEqual([both.id]);
    },
  );

  it("given a quote inside a word, then the word is still one plain word", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Quoted gate words" });
    expect(foundIds(await search('gate"'))).toEqual([l.id]);
    expect(foundIds(await search('"quoted" "gate"'))).toEqual([l.id]);
  });

  it.each(["*", '"', "!!!", "- -", "...", "()", "\\", "( ) * : ^"])("given punctuation-only words %s, then the real D1 full-text search answers an empty page, not an error", async (words) => {
    await lesson({ n: 1, audience: "public", title: "Some gate lesson" });
    const r = await call(TOOL_SEARCH, { words });
    expect(r.kind, words).toBe("ok");
    expect(foundIds(textOf(r))).toEqual([]);
  });

  it.each(["gate !!!", "!!! gate", 'gate " *', "gate - deploy"])("given punctuation-only words beside real ones (%s), then the real D1 full-text search answers a page, not an error", async (words) => {
    await lesson({ n: 1, audience: "public", title: "Some gate deploy lesson" });
    const r = await call(TOOL_SEARCH, { words });
    expect(r.kind, words).toBe("ok");
  });

  it("given a control character, then invalid_arguments", async () => {
    expect(await call(TOOL_SEARCH, { words: "gate\u0000x" })).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
  });
});

describe("security: tampered full-text rows (B24)", () => {
  it("given a full-text row with no lessons row (a tampered index, or a Proposal's text), then it is never returned", async () => {
    await DB.prepare("INSERT INTO lesson_search_public (rowid, id, text) VALUES (9999, 'L-0000000777', 'Proposal leak text')").bind().run();
    await DB.prepare("INSERT INTO lesson_search (rowid, id, text) VALUES (9999, 'L-0000000777', 'Proposal leak text')").bind().run();
    expect(foundIds(await search("leak"))).toEqual([]);
    expect(foundIds(await search("leak", OWNER))).toEqual([]);
    expect(await search("leak")).not.toContain("Proposal leak text");
  });

  it("given a full-text row left over for a tombstone, then the hit gives its withdrawn state and no text", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Tombstone leftover probe" });
    const rowid = (await DB.prepare("SELECT rowid AS r FROM lessons WHERE id = ?").bind(l.id).first<{ r: number }>())?.r;
    await withdrawn(l);
    await DB.prepare("INSERT INTO lesson_search_public (rowid, id, text) VALUES (?, ?, 'Tombstone leftover probe')").bind(rowid, l.id).run();
    const page = await search("leftover");
    expect(page).not.toContain("Tombstone leftover probe");
    for (const f of (JSON.parse(page) as { found: { state: string }[] }).found) expect(f.state).toBe("withdrawn");
  });

  it("given a Proposal's stored Record put in lessons as public, with its text indexed, then read and search answer unavailable for a Visitor and the Owner, never its text (security 3, #404 note 2)", async () => {
    const proposed = proposal(1, "Unpublished proposal probe");
    await DB.prepare("INSERT INTO lessons (id, record, audience, state) VALUES ('L-0000000555', ?, 'public', 'published')").bind(proposed).run();
    const rowid = (await DB.prepare("SELECT rowid AS r FROM lessons WHERE id = 'L-0000000555'").first<{ r: number }>())?.r;
    for (const t of ["lesson_search", "lesson_search_public"]) await DB.prepare(`INSERT INTO ${t} (rowid, id, text) VALUES (?, 'L-0000000555', 'Unpublished proposal probe')`).bind(rowid).run();
    for (const who of [VISITOR, OWNER]) {
      expect(await call(TOOL_READ, { id: "L-0000000555" }, who)).toEqual(UNAVAILABLE);
      expect(await call(TOOL_SEARCH, { words: "unpublished" }, who)).toEqual(UNAVAILABLE);
    }
  });

  it("given a tampered lessons.record behind a hit, then search answers unavailable, not the edited text", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Real searchable title" });
    await DB.prepare("UPDATE lessons SET record = ? WHERE id = ?").bind(l.record.replace("Real searchable title", "Edited searchable title"), l.id).run();
    expect(await call(TOOL_SEARCH, { words: "searchable" })).toEqual(UNAVAILABLE);
  });
});
