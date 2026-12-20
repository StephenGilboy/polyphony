// The Repertoire Motif's own domain (REP-0003): its manifest, its argument
// check and its answer mapping. Pure.
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { READ_DESCRIPTION, SEARCH_DESCRIPTION, THEMES_DESCRIPTION, TOOL_READ, TOOL_SEARCH, TOOL_THEMES, repertoireManifest } from "../src/domain/manifest.ts";
import { INTERNAL, UNAVAILABLE, failure, knownThemes, readAnswer, searchAnswer, themesAnswer } from "../src/domain/tools.ts";

const caps = { id: 16, words: 12 };

describe("manifest", () => {
  it("is a ToolManifest Counterpoint accepts, for motif repertoire, every Tool needing repertoire:read", () => {
    const m = repertoireManifest(CONTRACT_VERSION);
    expect(m.motif).toBe("repertoire");
    expect(parseManifest(JSON.stringify(m)).ok).toBe(true);
    expect(m.tools.map((t) => t.name)).toEqual([TOOL_THEMES, TOOL_SEARCH, TOOL_READ]);
    for (const t of m.tools) {
      expect(t.required_scope).toBe("repertoire:read");
      expect((t.input_schema as { additionalProperties?: unknown }).additionalProperties).toBe(false);
    }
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
    expect(parseArgs(TOOL_READ, '{"id":"L-0000000001"}', { id: undefined, words: 12 }).ok).toBe(false);
  });

  it("search takes words within their cap and, optionally, a non-empty list of distinct Theme strings", () => {
    expect(parseArgs(TOOL_SEARCH, '{"words":"merge queue"}', caps)).toEqual({ ok: true, value: { tool: TOOL_SEARCH, words: "merge queue", themes: null } });
    expect(parseArgs(TOOL_SEARCH, '{"words":"gate","themes":["ci","testing"]}', caps)).toEqual({ ok: true, value: { tool: TOOL_SEARCH, words: "gate", themes: ["ci", "testing"] } });
    for (const bad of ["{}", '{"words":1}', `{"words":"${"x".repeat(13)}"}`, '{"words":"\\ud800"}', '{"words":"x","themes":[]}', '{"words":"x","themes":"ci"}', '{"words":"x","themes":[1]}', '{"words":"x","themes":["ci","ci"]}', '{"words":"x","themes":null}', '{"words":"x","extra":1}'])
      expect(parseArgs(TOOL_SEARCH, bad, caps).ok, bad).toBe(false);
    expect(parseArgs(TOOL_SEARCH, '{"words":"x"}', { id: 16, words: undefined }).ok).toBe(false);
  });

  it.each(["viewer", "owner", "audience", "groups", "subject"])("security: refuses a %s argument, so the Viewer never comes from arguments (FU-789)", (key) => {
    expect(parseArgs(TOOL_READ, JSON.stringify({ id: "L-0000000001", [key]: "owner" }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_THEMES, JSON.stringify({ [key]: { owner: {} } }), caps).ok).toBe(false);
    expect(parseArgs(TOOL_SEARCH, JSON.stringify({ words: "x", [key]: "owner" }), caps).ok).toBe(false);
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

  it("a Theme filter is kept only when every Theme is in the vocabulary the core answered", () => {
    expect(knownThemes(["ci"], ["ci", "testing"])).toBe(true);
    expect(knownThemes(["ci", "testing"], ["ci", "testing"])).toBe(true);
    expect(knownThemes(["ci", "nope"], ["ci", "testing"])).toBe(false);
    expect(knownThemes(["CI"], ["ci"])).toBe(false);
  });
});
