// The Repertoire Motif's own domain (REP-0003): its manifest, its argument
// check and its answer mapping. Pure.
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { MAX_FILTER_THEMES, MAX_FILTER_THEME_BYTES, parseArgs } from "../src/domain/args.ts";
import {
  CURATION_TOOLS,
  HAND_IN_TOOLS,
  MY_PROPOSALS_DESCRIPTION,
  PROPOSE_DESCRIPTION,
  READ_DESCRIPTION,
  SEARCH_DESCRIPTION,
  THEMES_DESCRIPTION,
  TOOL_APPROVE,
  TOOL_AUDIENCE_SET,
  TOOL_DECLINE,
  TOOL_IMPORT,
  TOOL_MY_PROPOSALS,
  TOOL_PROPOSAL,
  TOOL_PROPOSALS,
  TOOL_PROPOSE,
  TOOL_READ,
  TOOL_SEARCH,
  TOOL_THEMES,
  TOOL_WITHDRAW,
  repertoireManifest,
} from "../src/domain/manifest.ts";
import { INTERNAL, UNAVAILABLE, failure, readAnswer, searchAnswer, themesAnswer } from "../src/domain/tools.ts";

const caps = { id: 16, words: 12, proposal: 40 };

describe("manifest", () => {
  it("is a ToolManifest Counterpoint accepts, for motif repertoire: the reading Tools need repertoire:read, the seven curation Tools repertoire:curate (REP-0005)", () => {
    const m = repertoireManifest(CONTRACT_VERSION);
    expect(m.motif).toBe("repertoire");
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
    expect(m.tools.map((t) => t.name)).toEqual([TOOL_THEMES, TOOL_SEARCH, TOOL_READ, TOOL_PROPOSALS, TOOL_PROPOSAL, TOOL_IMPORT, TOOL_APPROVE, TOOL_DECLINE, TOOL_WITHDRAW, TOOL_AUDIENCE_SET]);
    expect(CURATION_TOOLS).toEqual([TOOL_PROPOSALS, TOOL_PROPOSAL, TOOL_IMPORT, TOOL_APPROVE, TOOL_DECLINE, TOOL_WITHDRAW, TOOL_AUDIENCE_SET]);
    for (const t of m.tools) {
      expect(t.required_scope).toBe(CURATION_TOOLS.includes(t.name) ? "repertoire:curate" : "repertoire:read");
      expect((t.input_schema as { additionalProperties?: unknown }).additionalProperties).toBe(false);
    }
  });

  it("security: has repertoire.propose and repertoire.my_proposals only when told that handing in is open, under repertoire:propose alone, last, and changes nothing else (REP-0004, D-465)", () => {
    const closed = repertoireManifest(CONTRACT_VERSION);
    expect(repertoireManifest(CONTRACT_VERSION, false)).toEqual(closed);
    expect(JSON.stringify(closed)).not.toContain("repertoire:propose");
    const open = repertoireManifest(CONTRACT_VERSION, true);
    expect(parseManifest(JSON.stringify(open)).ok).toBe(true);
    expect(open.tools.slice(0, -2)).toEqual(closed.tools);
    expect(open.tools.slice(-2).map((t) => t.name)).toEqual(HAND_IN_TOOLS);
    expect(open.tools.at(-2)).toMatchObject({ name: TOOL_PROPOSE, required_scope: "repertoire:propose", description: PROPOSE_DESCRIPTION, input_schema: { additionalProperties: false, required: ["proposal"] } });
    expect(open.tools.at(-2)?.annotations).toBeUndefined();
    expect(open.tools.at(-1)).toMatchObject({ name: TOOL_MY_PROPOSALS, required_scope: "repertoire:propose", description: MY_PROPOSALS_DESCRIPTION, input_schema: { properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } });
  });

  it("tells an agent that a Lesson it hands in waits for the Owner, what to leave out, and that it doesn't choose who reads it (D-465)", () => {
    const tool = repertoireManifest(CONTRACT_VERSION, true).tools.find((t) => t.name === TOOL_PROPOSE);
    expect(tool?.description).toMatch(/never published by this: it waits for the Owner/);
    expect(tool?.description).toMatch(/leave out what even they mustn't see: a private project's real name/);
    expect(JSON.stringify(tool?.input_schema)).toMatch(/Leave audience out/);
  });

  it("marks approve, withdraw and audience_set destructive, and the two reading curation Tools read-only", () => {
    const hints = Object.fromEntries(repertoireManifest(CONTRACT_VERSION).tools.map((t) => [t.name, t.annotations ?? null]));
    for (const t of [TOOL_APPROVE, TOOL_WITHDRAW, TOOL_AUDIENCE_SET]) expect(hints[t]).toEqual({ destructiveHint: true });
    for (const t of [TOOL_PROPOSALS, TOOL_PROPOSAL]) expect(hints[t]).toEqual({ readOnlyHint: true });
  });

  it("says, on each Tool that lists likely duplicates and closest Lessons, that they compare words only and an empty list proves nothing (FU-865)", () => {
    const tools = Object.fromEntries(repertoireManifest(CONTRACT_VERSION, true).tools.map((t) => [t.name, t.description]));
    for (const t of [TOOL_PROPOSALS, TOOL_IMPORT, TOOL_PROPOSE]) {
      expect(tools[t]).toContain("likely duplicates, and the closest others");
      expect(tools[t]).toContain("compare words only: an empty one doesn't mean the Lesson is new");
    }
  });

  it("says that repertoire.import is safe to repeat and where the ones already open are listed (FU-881)", () => {
    const text = repertoireManifest(CONTRACT_VERSION).tools.find((t) => t.name === TOOL_IMPORT)?.description;
    expect(text).toContain("Safe to repeat");
    expect(text).toContain("already_open");
  });

  it("says that a refused import stores nothing and where to read why, since its answer isn't an error (REP-0020)", () => {
    const text = repertoireManifest(CONTRACT_VERSION).tools.find((t) => t.name === TOOL_IMPORT)?.description;
    expect(text).toContain("If any is refused, none is stored: imported is empty and refused names each by its place in the call");
  });

  it("tells an agent to use a listed Theme that fits, and otherwise to suggest one of at most three words (D-401)", () => {
    const tools = repertoireManifest(CONTRACT_VERSION, true).tools;
    for (const name of [TOOL_THEMES, TOOL_IMPORT, TOOL_PROPOSE]) expect(tools.find((t) => t.name === name)?.description, name).toMatch(/that fits?[^.]*otherwise suggest one of at most three words/);
  });

  it("security: has descriptions byte-equal to fixed text, so no Lesson text can appear in them (security 6)", () => {
    const [themes, search, read] = repertoireManifest(CONTRACT_VERSION).tools;
    expect(themes?.description).toBe(THEMES_DESCRIPTION);
    expect(search?.description).toBe(SEARCH_DESCRIPTION);
    expect(read?.description).toBe(READ_DESCRIPTION);
  });
});

describe("arguments", () => {
  it("themes takes none", () => {
    expect(parseArgs(TOOL_THEMES, "{}", caps)).toEqual({ ok: true, value: { tool: TOOL_THEMES } });
    expect(parseArgs(TOOL_THEMES, '{"x":1}', caps).ok).toBe(false);
  });

  it("read takes exactly an id within its cap", () => {
    expect(parseArgs(TOOL_READ, '{"id":"L-0000000001"}', caps)).toEqual({ ok: true, value: { tool: TOOL_READ, id: "L-0000000001" } });
    for (const bad of ["{}", '{"id":1}', `{"id":"${"x".repeat(17)}"}`, '{"id":"\\ud800"}', "[]", "null"]) expect(parseArgs(TOOL_READ, bad, caps).ok, bad).toBe(false);
    expect(parseArgs(TOOL_READ, '{"id":"L-0000000001"}', { ...caps, id: undefined }).ok).toBe(false);
  });

  it("search takes words within their cap and, optionally, a non-empty list of distinct Theme strings", () => {
    expect(parseArgs(TOOL_SEARCH, '{"words":"merge queue"}', caps)).toEqual({ ok: true, value: { tool: TOOL_SEARCH, words: "merge queue", themes: null } });
    expect(parseArgs(TOOL_SEARCH, '{"words":"gate","themes":["ci","testing"]}', caps)).toEqual({ ok: true, value: { tool: TOOL_SEARCH, words: "gate", themes: ["ci", "testing"] } });
    for (const bad of ["{}", '{"words":1}', `{"words":"${"x".repeat(13)}"}`, '{"words":"\\ud800"}', '{"words":"x","themes":[]}', '{"words":"x","themes":"ci"}', '{"words":"x","themes":[1]}', '{"words":"x","themes":["ci","ci"]}', '{"words":"x","themes":null}', '{"words":"x","extra":1}'])
      expect(parseArgs(TOOL_SEARCH, bad, caps).ok, bad).toBe(false);
    expect(parseArgs(TOOL_SEARCH, '{"words":"x"}', { ...caps, words: undefined }).ok).toBe(false);
  });

  it("search takes at most MAX_FILTER_THEMES Themes of at most MAX_FILTER_THEME_BYTES each (REP-0014: no vocabulary bounds them any more)", () => {
    const themes = (n: number, len: number) => Array.from({ length: n }, (_, i) => String(i).padStart(len, "t"));
    const parsed = (list: string[]) => parseArgs(TOOL_SEARCH, JSON.stringify({ words: "gate", themes: list }), caps).ok;
    expect(parsed(themes(MAX_FILTER_THEMES, MAX_FILTER_THEME_BYTES))).toBe(true);
    expect(parsed(themes(MAX_FILTER_THEMES + 1, 4))).toBe(false);
    expect(parsed(themes(1, MAX_FILTER_THEME_BYTES + 1))).toBe(false);
  });

  it.each(["viewer", "owner", "audience", "groups", "subject"])("security: refuses a %s argument, so the Viewer never comes from arguments (FU-789)", (key) => {
    expect(parseArgs(TOOL_READ, JSON.stringify({ id: "L-0000000001", [key]: "owner" }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_THEMES, JSON.stringify({ [key]: { owner: {} } }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_SEARCH, JSON.stringify({ words: "x", [key]: "owner" }), caps).ok).toBe(false);
  });

  it("proposals takes nothing, a reference to start after, or a first day", () => {
    expect(parseArgs(TOOL_PROPOSALS, "{}", caps)).toEqual({ ok: true, value: { tool: TOOL_PROPOSALS, after: null, firstDay: null } });
    expect(parseArgs(TOOL_PROPOSALS, '{"after":"P-0000000001"}', caps)).toEqual({ ok: true, value: { tool: TOOL_PROPOSALS, after: "P-0000000001", firstDay: null } });
    for (const bad of ['{"after":1}', '{"after":null}', `{"after":"${"x".repeat(33)}"}`, '{"x":1}']) expect(parseArgs(TOOL_PROPOSALS, bad, caps).ok, bad).toBe(false);
  });

  it("proposal and decline take a reference; decline a reason word too", () => {
    expect(parseArgs(TOOL_PROPOSAL, '{"reference":"P-0000000001"}', caps)).toEqual({ ok: true, value: { tool: TOOL_PROPOSAL, reference: "P-0000000001" } });
    expect(parseArgs(TOOL_DECLINE, '{"reference":"P-0000000001","reason":"wrong"}', caps)).toEqual({ ok: true, value: { tool: TOOL_DECLINE, reference: "P-0000000001", reason: "wrong" } });
    for (const bad of ["{}", '{"reference":1}', `{"reference":"${"x".repeat(33)}"}`, '{"reference":"\\ud800"}']) expect(parseArgs(TOOL_PROPOSAL, bad, caps).ok, bad).toBe(false);
    for (const bad of ['{"reference":"P-0000000001"}', '{"reference":"P-0000000001","reason":1}', `{"reference":"P-0000000001","reason":"${"x".repeat(33)}"}`]) expect(parseArgs(TOOL_DECLINE, bad, caps).ok, bad).toBe(false);
  });

  it("import takes a non-empty list of Proposal texts, each within propose's cap, passed on unchanged", () => {
    const one = '{"title":"x"}';
    expect(parseArgs(TOOL_IMPORT, JSON.stringify({ proposals: [one, one] }), caps)).toEqual({ ok: true, value: { tool: TOOL_IMPORT, proposals: [one, one] } });
    for (const bad of ['{"proposals":[]}', "{}", '{"proposals":"x"}', '{"proposals":[{"title":"x"}]}', `{"proposals":["${"x".repeat(41)}"]}`, '{"proposals":["\\ud800"]}'])
      expect(parseArgs(TOOL_IMPORT, bad, caps).ok, bad).toBe(false);
    expect(parseArgs(TOOL_IMPORT, JSON.stringify({ proposals: [one] }), { ...caps, proposal: undefined }).ok).toBe(false);
  });

  it("propose takes exactly one Proposal text within its cap, passed on unchanged, and nothing that says who may read it (REP-0004)", () => {
    const one = '{"title":"x"}';
    expect(parseArgs(TOOL_PROPOSE, JSON.stringify({ proposal: one }), caps)).toEqual({ ok: true, value: { tool: TOOL_PROPOSE, proposal: one } });
    expect(parseArgs(TOOL_PROPOSE, JSON.stringify({ proposal: "x".repeat(40) }), caps).ok).toBe(true);
    for (const bad of [{}, { proposal: 1 }, { proposal: [one] }, { proposals: [one] }, { proposal: "x".repeat(41) }, { proposal: "\ud800" }, { proposal: one, audience: "public" }]) expect(parseArgs(TOOL_PROPOSE, JSON.stringify(bad), caps).ok, JSON.stringify(bad)).toBe(false);
    expect(parseArgs(TOOL_PROPOSE, JSON.stringify({ proposal: one }), { ...caps, proposal: undefined }).ok).toBe(false);
  });

  it("approve takes exactly one reference (FU-895), as its schema says; withdraw an id and a reason; audience_set an id and an Audience word", () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => `P-${String(i).padStart(10, "0")}`);
    expect(parseArgs(TOOL_APPROVE, JSON.stringify({ references: refs(1) }), caps)).toEqual({ ok: true, value: { tool: TOOL_APPROVE, references: refs(1) } });
    expect(repertoireManifest(CONTRACT_VERSION).tools.find((t) => t.name === TOOL_APPROVE)?.input_schema).toMatchObject({ properties: { references: { minItems: 1, maxItems: 1 } } });
    for (const bad of [{ references: [] }, { references: refs(2) }, { references: [1] }, {}]) expect(parseArgs(TOOL_APPROVE, JSON.stringify(bad), caps).ok).toBe(false);
    expect(parseArgs(TOOL_WITHDRAW, '{"id":"L-0000000001","reason":"mistaken"}', caps)).toEqual({ ok: true, value: { tool: TOOL_WITHDRAW, id: "L-0000000001", reason: "mistaken" } });
    expect(parseArgs(TOOL_AUDIENCE_SET, '{"id":"L-0000000001","audience":"owner"}', caps)).toEqual({ ok: true, value: { tool: TOOL_AUDIENCE_SET, id: "L-0000000001", audience: "owner" } });
    for (const bad of ['{"id":"L-0000000001"}', '{"reason":"mistaken"}', `{"id":"${"x".repeat(17)}","reason":"mistaken"}`]) expect(parseArgs(TOOL_WITHDRAW, bad, caps).ok, bad).toBe(false);
    for (const bad of ['{"id":"L-0000000001"}', '{"id":"L-0000000001","audience":1}']) expect(parseArgs(TOOL_AUDIENCE_SET, bad, caps).ok, bad).toBe(false);
  });

  it.each(["viewer", "owner", "subject", "grant", "client_id"])("security: no curation Tool takes a %s argument, so who calls comes only from the claims", (key) => {
    expect(parseArgs(TOOL_PROPOSALS, JSON.stringify({ [key]: "x" }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_IMPORT, JSON.stringify({ proposals: ["{}"], [key]: "x" }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_PROPOSAL, JSON.stringify({ reference: "P-0000000001", [key]: "x" }), caps).ok).toBe(false);
  });

  it("refuses a Tool it doesn't know", () => {
    expect(parseArgs("repertoire.shelf", '{"words":"x"}', caps).ok).toBe(false);
  });
});

describe("answers", () => {
  it("maps the core's found and not_found both to ok, so a hidden Lesson answers as a missing one", () => {
    const nf = readAnswer({ ok: true, value: { result: "not_found" } }, 0);
    expect(nf.result).toEqual({ kind: "ok", content: [{ type: "text", text: '{"result":"not_found"}' }] });
    expect(readAnswer({ ok: true, value: { result: "found", view: {}, text: "t" } }, 3).counts).toEqual({ items: 1, hits: 3, appended: 0, synced: 0 });
  });

  it("security: an invalid Owner value or a tampered stored Record is unavailable, never a fallback", () => {
    expect(failure({ type: "InvalidOwner" }).result).toBe(UNAVAILABLE);
    expect(failure({ type: "StoredInvalid", detail: { argument: "records" } }).result).toBe(UNAVAILABLE);
  });

  it("an id that isn't a Lesson id is invalid_arguments; anything else is internal", () => {
    expect(failure({ type: "InvalidWire", detail: { argument: "id" } }).result).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
    expect(failure({ type: "InvalidWire", detail: { argument: "caller" } }).result).toBe(INTERNAL);
    expect(themesAnswer({ ok: false, error: { type: "Internal" } }).result).toBe(INTERNAL);
  });

  it("words the core refuses are invalid_arguments (their spelling says nothing about what is stored)", () => {
    expect(failure({ type: "Refused", detail: { argument: "words" } }).result).toEqual({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });
    expect(failure({ type: "Refused", detail: { argument: "config" } }).result).toBe(INTERNAL);
  });

  it("search answers the core's page as ok, counting the Lessons found and the Records given", () => {
    const page = searchAnswer({ ok: true, value: { found: [{}, {}], text: "t" } }, 5);
    expect(page.result).toEqual({ kind: "ok", content: [{ type: "text", text: '{"found":[{},{}],"text":"t"}' }] });
    expect(page.counts).toEqual({ items: 2, hits: 5, appended: 0, synced: 0 });
    expect(searchAnswer({ ok: false, error: { type: "StoredInvalid" } }, 1).result).toBe(UNAVAILABLE);
  });

});
