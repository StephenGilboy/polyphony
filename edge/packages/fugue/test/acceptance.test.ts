// FUG-0002 acceptance, in the Workers runtime: fugue-core's checks and rules
// reached from TypeScript through @polyphony/fugue, every decision made in
// WASM.
import * as fugue from "@polyphony/fugue";
import {
  type BindingError,
  type Decision,
  type PostIndex,
  type Result,
  acceptPost,
  checkNote,
  checkPost,
  featuredList,
  feedAppend,
  latestPage,
  latestQuery,
  limits,
  loadConfig,
  verifyPostIndex,
  moderate,
  moderationGate,
  noteMarkdown,
  publicPost,
  textMarkdown,
} from "@polyphony/fugue";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  FIRST_POST,
  NOTE_TEXT,
  NOW,
  NO_ANSWERS,
  OPEN_FACTS,
  SAFE,
  VERIFIED_KEY,
  indexText,
  listed,
  noteEntry,
  postText,
  noteRow,
  row,
  signIndex,
  stagingIndexText,
} from "./fixtures/fugue";
import { scenario } from "./fixtures/scenario";
import expected from "./fixtures/scenario-expected.json";
import { errorOf, rules, signedIndex, value, world } from "./helpers";

/** The package's public runtime names: a change here is a reviewed change. */
const PUBLIC_NAMES = [
  "acceptPost",
  "acceptResponse",
  "acknowledgement",
  "asksFirst",
  "callSender",
  "checkDraft",
  "checkNote",
  "checkPage",
  "checkPageDraft",
  "checkPost",
  "createIndexVerifyingKeys",
  "createKeys",
  "draftPageHost",
  "dropCountExpired",
  "duplicateKeyExpired",
  "feature",
  "featuredList",
  "feedAppend",
  "floodStep",
  "importIndexSigningKey",
  "indexAtLeast",
  "indexEntry",
  "isOwner",
  "latestEmpty",
  "latestPage",
  "latestQuery",
  "limitMessage",
  "limits",
  "listingSince",
  "loadConfig",
  "moderate",
  "moderationGate",
  "myResponses",
  "nextIndexGeneration",
  "nextIndexQuestion",
  "nextPageIndexQuestion",
  "notFound",
  "noteMarkdown",
  "noteSearchRow",
  "noteSearchSync",
  "pageDiff",
  "pageIndexAtLeast",
  "pageListing",
  "pendingDisposition",
  "pollAnswer",
  "pollTallies",
  "postDiff",
  "postSearchText",
  "publicNote",
  "publicPage",
  "publicPost",
  "publishIndex",
  "publishPageIndex",
  "reactionAnswer",
  "reactionChange",
  "reactionTallies",
  "responseLimits",
  "restoreDraft",
  "retention",
  "searchBatch",
  "searchPage",
  "searchSync",
  "searchWords",
  "signNextIndex",
  "signNextPageIndex",
  "sorterSchema",
  "tallyLimits",
  "textMarkdown",
  "unpublishEntry",
  "unpublishIndex",
  "unpublishPageIndex",
  "unpublishPageQuestion",
  "unpublishQuestion",
  "verifyPageIndex",
  "verifyPostIndex",
  "voteChange",
  "withdrawQuestion",
  "withdrawn",
];

describe("fugue-core's checks and rules, callable through @polyphony/fugue", () => {
  it("export exactly the committed public names, each a function, and no class", () => {
    expect(Object.keys(fugue).sort()).toEqual(PUBLIC_NAMES);
    for (const name of PUBLIC_NAMES) {
      const f = (fugue as Record<string, unknown>)[name];
      expect(typeof f).toBe("function");
      expect(Function.prototype.toString.call(f).startsWith("class")).toBe(false);
    }
  });

  it("give in workerd the answers the committed scenario gives (Node gives the same: test/node)", async () => {
    expect(JSON.parse(JSON.stringify(await scenario()))).toEqual(expected);
  });

  it("list every cap by entry and argument, as plain frozen data", () => {
    const l = limits();
    expect(Object.isFrozen(l.bytes)).toBe(true);
    expect(l.bytes.accept_response?.text).toBeGreaterThan(0);
    expect(l.items.feed_append?.notes).toBe(l.items.public_post?.["answers.featured"]);
    expect(l.missing_over_cap.moderate).toEqual(["safety", "sorter"]);
  });
});

describe("request text and wire inputs", () => {
  it("leave request text as the reader sent it: the core refuses duplicate keys and floats in it", async () => {
    const w = await world();
    const dup = FIRST_POST.replace('"slug":"first-post"', '"slug":"first-post","slug":"first-post"');
    expect(rules(checkPost(dup)).length).toBeGreaterThan(0);
    const float = FIRST_POST.replace('"revision":2', '"revision":2.0');
    expect(rules(checkPost(float)).length).toBeGreaterThan(0);
    expect(errorOf(acceptPost(w.index, "first-post", float)).type).toBe("Refused");
  });
});

describe("errors cross as typed values", () => {
  it("are the core's problems, a wire path, a path-only TooLarge, or MalformedInput: never a throw", async () => {
    const w = await world();
    const results: Result<unknown>[] = [
      checkPost("{"),
      moderationGate({ ...OPEN_FACTS, extra: 1 } as never, VERIFIED_KEY, w.config),
      featuredList(Array.from({ length: (limits().items.featured_list?.rows ?? 0) + 1 }, () => ""), w.config),
      checkNote(undefined as unknown as string, w.config),
    ];
    expect(results.map((r) => errorOf(r).type)).toEqual(["Refused", "WireShape", "TooLarge", "MalformedInput"]);
    expectTypeOf<BindingError["type"]>().toEqualTypeOf<
      "Refused" | "WireShape" | "TooLarge" | "QueryMismatch" | "GateMismatch" | "SameKeyBytes" | "MalformedInput" | "Internal"
    >();
  });
});

describe("moderation", () => {
  it("gives a Disposition only through moderate, on the gate's facts, for the gate's sender", async () => {
    const w = await world();
    const { run_models, gate } = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config));
    expect(run_models).toBe(true);
    const d: Decision = value(moderate(gate, VERIFIED_KEY, SAFE));
    // The sorter didn't answer: the core Holds.
    expect(d.disposition).toBe("held");
  });
});

describe("checked values come from the core's own check", () => {
  it("make a signed Post index a handle, and refuse one for the other environment as the core does", async () => {
    const w = await world();
    const signed = await signIndex(await stagingIndexText());
    const index: PostIndex = value(await verifyPostIndex(signed, w.indexKeys, "staging", 0));
    expect(index.index.generation).toBe(3);
    expect(rules(await verifyPostIndex(signed, w.indexKeys, "production", 0))).toEqual(["wrong_environment"]);
    expect(errorOf(loadConfig("{}")).type).toBe("Refused");
  });

  it("refuse a Post version the index doesn't list", async () => {
    const w = await world();
    expect(rules(acceptPost(w.index, "first-post", postText("first-post", 3)))).toEqual(["hash_mismatch"]);
    expect(rules(acceptPost(w.index, "third-post", postText("third-post", 1)))).toEqual(["not_listed"]);
  });
});

describe("Markdown twins", () => {
  it("print through textMarkdown and noteMarkdown, from the core's to_subset_markdown", async () => {
    const w = await world();
    expect(value(textMarkdown(w.index, "first-post", FIRST_POST))).toEqual([{ block: 0, markdown: "Some *plain* words." }]);
    expect(value(noteMarkdown(NOTE_TEXT, w.config))).toBe("Short *and* sweet.");
  });
});

describe("feedAppend", () => {
  it("appends in Rust only the index's Posts not logged, with the Notes given", async () => {
    const w = await world();
    const entries = value(feedAppend(w.index, [{ slug: "second-post", feed_revision: 1 }], [{ id: "n1", at: NOW - 10 }], [], undefined, NOW));
    expect(entries.map((e) => e.item.kind)).toEqual(["post", "note"]);
    expect(entries[0]?.item).toMatchObject({ slug: "first-post", feed_revision: 2 });
  });

  it("keeps seq and feed time non-decreasing across batches, each with the previous batch's last entry as tail", async () => {
    const w = await world();
    const first = value(feedAppend(undefined, [], [{ id: "n1", at: NOW - 100 }, { id: "n2", at: NOW - 50 }], [], undefined, NOW));
    const last = first[first.length - 1];
    if (last === undefined) throw new Error("no entries");
    // The index's Posts ride in the last batch.
    const second = value(feedAppend(w.index, [], [{ id: "n3", at: NOW - 200 }], [], { seq: last.seq, feed_time: last.feed_time }, NOW));
    const all = [...first, ...second];
    for (let i = 1; i < all.length; i++) {
      expect(all[i]?.seq).toBeGreaterThan(all[i - 1]?.seq ?? 0);
      expect(all[i]?.feed_time).toBeGreaterThanOrEqual(all[i - 1]?.feed_time ?? 0);
    }
    expect(second.filter((e) => e.item.kind === "post")).toHaveLength(2);
  });

  it("refuses a pair for an older feed_revision of a listed slug", async () => {
    const older = await listed(FIRST_POST, "first-post", 2);
    const index = await signedIndex(indexText("staging", 3, [{ ...older, feed_revision: 2 }]));
    expect(errorOf(feedAppend(index, [{ slug: "first-post", feed_revision: 1 }], [], [], undefined, NOW))).toEqual({
      type: "WireShape",
      detail: { path: "logged[0]" },
    });
  });
});

describe("featured rows", () => {
  it("are all shown up to the ceiling, never dropped or picked", async () => {
    const w = await world();
    const rows = [row("One."), row("Two.")];
    expect(value(publicPost(w.index, "first-post", FIRST_POST, { ...NO_ANSWERS, featured: rows }, w.config)).body.featured.map((r) => r.text)).toEqual([
      "One.",
      "Two.",
    ]);
  });
});

describe("latest, in two phases", () => {
  it("pages from what phase one asked for, and the next page follows the cursor", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    expect(q.restarted).toBe(true);
    const notes = await Promise.all([4, 3, 2].map((n) => noteRow(`n${n}`)));
    const page = value(latestPage(q.query, [4, 3, 2, 1].map(noteEntry), w.index, [], notes));
    expect(page.body.items.map((i) => [i.kind, i.kind === "note" ? i.id : undefined])).toEqual([4, 3, 2].map((n) => ["note", `n${n}`]));
    const next = value(latestQuery(page.body.cursor ?? undefined, NOW, "staging", w.keys, w.config));
    expect(next.restarted).toBe(false);
  });

  it("never parses the fetched rows in TS: they go to Rust as one stringified wire", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const parse = vi.spyOn(JSON, "parse");
    value(latestPage(q.query, [noteEntry(1)], w.index, [], [await noteRow("n1")]));
    for (const [text] of parse.mock.calls) expect(String(text).startsWith('{"ok":')).toBe(true);
    parse.mockRestore();
  });
});
