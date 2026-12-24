// REP-0003 acceptance: repertoire.search over published Lessons, ranked by
// D1 full-text search, Themes filtering before the page is cut, and the
// empty Library. Lessons are made through the binding and stored with
// storeRecord.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_SEARCH, repertoireManifest } from "../src/domain/manifest.ts";
import { OWNER, body, call, callLogged, lesson, reset, withdrawn } from "./fixtures/world.ts";

beforeEach(reset);

type Page = { found: { id: string; state: string; text?: Record<string, unknown> }[]; text: string };

const ids = (p: Page) => p.found.map((f) => f.id);
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };

describe("repertoire.search", () => {
  it("given words, then published Lessons the caller may see are ranked by full-text search and returned with id, title, Applies when, Basis, age and state", async () => {
    // The weaker match has the lower id, so only the rank puts the stronger first.
    const weak = await lesson({ n: 1, audience: "public", title: "Unrelated title words", learned: "Record a baseline first." });
    const strong = await lesson({ n: 2, audience: "public", title: "Baseline baseline baseline", learned: "Record a baseline first." });
    await lesson({ n: 3, audience: "public", title: "Nothing in common", learned: "Other words entirely." });
    const page = body<Page>(await call(TOOL_SEARCH, { words: "baseline" }));
    expect(ids(page)).toEqual([strong.id, weak.id]);
    expect(page.found[0]).toMatchObject({ state: "published", id: strong.id, text: { title: "Baseline baseline baseline", applies_when: "when a check is about to be removed", basis: "measured" } });
    expect(page.text).toContain("Baseline baseline baseline");
    expect(page.text).toContain("Example licence 1.0");
  });

  it("given Lessons that rank the same, then the lower id comes first, whatever order they were stored in", async () => {
    const later = await lesson({ n: 2, audience: "public", title: "Tied probe words" });
    const earlier = await lesson({ n: 1, audience: "public", title: "Tied probe words" });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: "tied" })))).toEqual([earlier.id, later.id].sort());
  });

  it("given several words, then a Lesson must match every word", async () => {
    const both = await lesson({ n: 1, audience: "public", title: "Merge queue speed" });
    await lesson({ n: 2, audience: "public", title: "Merge conflicts" });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: "merge speed" })))).toEqual([both.id]);
  });

  it("given Themes, then they filter before the page is cut, so a matching Lesson ranked past 8 among all hits is still found", async () => {
    for (let n = 1; n <= 10; n++) await lesson({ n, audience: "public", title: `Gate gate gate ${n}`, themes: ["ci"] });
    const last = await lesson({ n: 11, audience: "public", title: "Unrelated gate", learned: "Words.", themes: ["testing"] });
    const all = body<Page>(await call(TOOL_SEARCH, { words: "gate" }));
    expect(all.found).toHaveLength(8);
    expect(ids(all)).not.toContain(last.id);
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: "gate", themes: ["testing"] })))).toEqual([last.id]);
    expect(body<Page>(await call(TOOL_SEARCH, { words: "gate", themes: ["merging"] })).found).toEqual([]);
  });

  it("given a Theme no Lesson the caller may see has, then the empty page, whether or not the config names it (REP-0014)", async () => {
    await lesson({ n: 1, audience: "public", title: "Gate", themes: ["ci"] });
    const empty = await call(TOOL_SEARCH, { words: "nothingmatches" });
    expect(body<Page>(empty).found).toEqual([]);
    for (const theme of ["merging", "not-a-theme", "Not A Theme"]) expect(await call(TOOL_SEARCH, { words: "gate", themes: [theme] }), theme).toEqual(empty);
    expect(body<Page>(await call(TOOL_SEARCH, { words: "gate", themes: ["not-a-theme", "ci"] })).found).toHaveLength(1);
  });

  it("given a withdrawn Lesson, then it is never a search hit", async () => {
    const l = await withdrawn(await lesson({ n: 1, audience: "public", title: "Withdrawn distinctive" }));
    expect(body<Page>(await call(TOOL_SEARCH, { words: "distinctive" })).found).toEqual([]);
    expect(body<Page>(await call(TOOL_SEARCH, { words: "distinctive" }, OWNER)).found).toEqual([]);
    expect(l.id.length).toBeGreaterThan(0);
  });

  it("given a superseded Lesson, when found, then its state and pointer are shown", async () => {
    const old = await lesson({ n: 1, audience: "public", title: "Old pointer way" });
    const now = await lesson({ n: 2, audience: "public", title: "New pointer way", supersedes: [old] });
    const page = body<Page>(await call(TOOL_SEARCH, { words: "pointer" }));
    expect(ids(page).sort()).toEqual([old.id, now.id].sort());
    expect(JSON.stringify(page.found.find((f) => f.id === old.id))).toContain(now.id);
  });

  it("given a hit superseded by more Lessons than the per-hit cap, then the two lowest-id linkers are shown and the rest are not loaded", async () => {
    const target = await lesson({ n: 900, audience: "public", title: "Capped target" });
    const linkers = [];
    for (let n = 1; n <= 3; n++) linkers.push(await lesson({ n, audience: "public", title: `Linker ${n}`, supersedes: [target] }));
    const { r, lines } = await callLogged(TOOL_SEARCH, { words: "capped" });
    const hit = JSON.stringify(body<Page>(r).found[0]);
    const sorted = linkers.map((l) => l.id).sort();
    expect(hit).toContain(sorted[0]);
    expect(hit).toContain(sorted[1]);
    expect(hit).not.toContain(sorted[2]);
    expect(JSON.parse(lines[0] ?? "{}").counts).toMatchObject({ items: 1, hits: 3 });
  });

  it("given a Library with nothing published, then the answer is exactly the Library framing line and the licence line with no Lessons", async () => {
    const page = body<Page>(await call(TOOL_SEARCH, { words: "anything" }));
    expect(page.found).toEqual([]);
    const lines = page.text.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("Content licence: Example licence 1.0");
    expect(body<Page>(await call(TOOL_SEARCH, { words: "anything" }, OWNER))).toEqual(page);
  });

  it("refuses empty, over-long or extra arguments as invalid_arguments", async () => {
    for (const args of [{}, { words: "" }, { words: "   " }, { words: 1 }, { words: "x".repeat(101) }, { words: "x", themes: [] }, { words: "x", themes: "ci" }, { words: "x", extra: 1 }])
      expect(await call(TOOL_SEARCH, args), JSON.stringify(args)).toEqual(INVALID);
  });

  // The question production's chat was asked, and a Lesson that answers it.
  const QUESTION = "What has the Owner learned about signing in again after a server adds a permission?";
  const SIGN_IN = { audience: "public", title: "A new permission means signing in again", learned: "When a server adds a permission, tell people first." } as const;

  it.each([QUESTION, "signing in again after server added permission", "login again, permissions", "sign in permission"])("given no Lesson with every word of %s, then the closest Lesson is found (FU-894)", async (words) => {
    const l = await lesson({ n: 1, ...SIGN_IN });
    await lesson({ n: 2, audience: "public", title: "Pin what you download" });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words })))).toEqual([l.id]);
  });

  it("given a Lesson with every word, then Lessons that are only close are left out (FU-894)", async () => {
    const every = await lesson({ n: 1, audience: "public", title: "Merge queue speed limits" });
    const close = await lesson({ n: 2, audience: "public", title: "Merge queue notes" });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: "merge queue speed" })))).toEqual([every.id]);
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: "merge queue colour" }))).sort()).toEqual([every.id, close.id].sort());
  });

  it("given close Lessons, then the best match comes first, at most 8 of them (FU-894)", async () => {
    for (let n = 1; n <= 9; n++) await lesson({ n, audience: "public", title: `Merge queue note ${n}` });
    const best = await lesson({ n: 10, audience: "public", title: "Merge queue speed" });
    const page = body<Page>(await call(TOOL_SEARCH, { words: "merge queue speed colour" }));
    expect(page.found).toHaveLength(8);
    expect(ids(page)[0]).toBe(best.id);
  });

  it.each(["What is the best recipe for chocolate cake?", "Who won the football match before the gate opened?", "What has the Owner learned about this?"])("given a question about something else (%s), then nothing is found, though a Lesson shares a word (FU-894)", async (words) => {
    await lesson({ n: 1, audience: "public", title: "What a recipe gate learned about this", learned: "Measure before you cut." });
    expect(body<Page>(await call(TOOL_SEARCH, { words })).found).toEqual([]);
  });

  it.each([
    ["What work does a worker do in winter?", "Worker"],
    ["Who deploys a deployment of troops?", "Deployment"],
    ["Which policy beats other policies?", "Policies"],
    ["Is a policy better than policies?", "Policy"],
    ["Is saving the same as savings?", "Saving"],
    ["Where is the app approval?", "Phone app colours"],
    ["per permission", "Pages per minute"],
  ])("given %s, when a Lesson (%s) shares only one word, then that one word never counts as two (FU-894)", async (words, title) => {
    await lesson({ n: 1, audience: "public", title });
    expect(body<Page>(await call(TOOL_SEARCH, { words })).found).toEqual([]);
  });

  it.each([
    ["Which permission is asked once per person?", "New permission needs a person to sign in"],
    ["Does the log show login errors?", "Login errors hide the cause"],
    ["Can the owner add an address?", "The owner changes an address"],
    ["How long does a run of the runbook take?", "Runbook takes long"],
  ])("given %s, then a short word in it never hides a longer one, so the Lesson (%s) is found (FU-894)", async (words, title) => {
    const l = await lesson({ n: 1, audience: "public", title });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words })))).toEqual([l.id]);
  });

  it("given Themes, then close Lessons are filtered by them too (FU-894)", async () => {
    const l = await lesson({ n: 1, ...SIGN_IN, themes: ["ci"] });
    expect(ids(body<Page>(await call(TOOL_SEARCH, { words: QUESTION, themes: ["ci"] })))).toEqual([l.id]);
    expect(body<Page>(await call(TOOL_SEARCH, { words: QUESTION, themes: ["testing"] })).found).toEqual([]);
  });

  it("tells the caller that a Lesson may be only close (FU-894)", () => {
    const tool = repertoireManifest(CONTRACT_VERSION).tools.find((t) => t.name === TOOL_SEARCH);
    expect(JSON.stringify(tool?.input_schema)).toMatch(/when no Lesson has them all, the closest[^"]*may be about something else/);
  });

  it("logs the Lessons answered and the Records given to the core, never the words", async () => {
    await lesson({ n: 1, audience: "public", title: "Loggable search probe" });
    const { lines } = await callLogged(TOOL_SEARCH, { words: "loggable" });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ outcome: "ok", tool: TOOL_SEARCH, reason: null, counts: { items: 1, hits: 1, appended: 0, synced: 0 } });
    expect(lines[0]).not.toContain("loggable");
    expect(lines[0]).not.toContain("Loggable");
  });
});
