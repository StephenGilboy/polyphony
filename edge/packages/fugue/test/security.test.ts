// FUG-0002 security scenarios (D-35), in the Workers runtime: the WASM
// loading a deployed Worker has. Each block names the story's security line
// it covers.
import * as fugue from "@polyphony/fugue";
import {
  type FugueConfig,
  type FugueKeys,
  type LatestQuery,
  type ModerationGate,
  type PostIndex,
  acceptPost,
  acceptResponse,
  checkNote,
  checkPost,
  createKeys,
  featuredList,
  feedAppend,
  latestPage,
  latestQuery,
  limits,
  moderate,
  moderationGate,
  pollTallies,
  publicPost,
  reactionChange,
  textMarkdown,
  voteChange,
} from "@polyphony/fugue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Live } from "../src/runtime";
import * as raw from "../wasm/fugue_wasm.js";
import {
  CHAT_SENDER,
  CONSTRUCTIVE,
  CURSOR_KEYS,
  DUPLICATE_KEY_SECRET,
  FIRST_POST,
  MUTED_FACTS,
  NOW,
  NOTE_TEXT,
  NO_ANSWERS,
  OPEN_FACTS,
  OTHER_KEY,
  SAFE,
  SECRETS,
  VERIFIED_KEY,
  VERIFIED_SENDER,
  noteEntry,
  responseText,
  row,
  secret,
} from "./fixtures/fugue";
import { type World, constructorsReachable, errorOf, noteRows, reachable, rules, value, world } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const L = limits();
const over = (n: number) => "a".repeat(n + 1);

// -------------------------------------------------------------------- keys

describe("security: who a fugue:respond call is from (FUG-0005)", () => {
  it("gives a verified Subject's key and kind, and the chat Subject's session key", async () => {
    const { config } = await world();
    expect(value(fugue.callSender(VERIFIED_SENDER, config))).toEqual({ sender_key: VERIFIED_KEY, kind: "verified" });
    expect(value(fugue.callSender(CHAT_SENDER, config)).kind).toBe("chat");
  });

  it("refuses the chat Subject without a chat session with the core's sender_mismatch, and no echo", async () => {
    const { config } = await world();
    const r = fugue.callSender({ subject: CHAT_SENDER.subject }, config);
    expect(rules(r)).toEqual(["sender_mismatch"]);
    expect(JSON.stringify(r)).not.toContain(CHAT_SENDER.subject);
  });

  it("gives one fixed wording per limit answer, never naming the limit, and none for allowed", () => {
    expect(value(fugue.limitMessage("allowed"))).toBeNull();
    const slow = value(fugue.limitMessage("slow_down"));
    expect(typeof slow).toBe("string");
    expect(value(fugue.limitMessage("full"))).not.toBe(slow);
    expect(slow).not.toMatch(/hour|day|post|limit/i);
  });

  it("stores a Response as the core's pending word, which is no Disposition", () => {
    const pending = value(fugue.pendingDisposition());
    expect(pending).toBe("pending");
    expect(["dropped", "held", "collected"]).not.toContain(pending);
  });
});

describe("security: a sender's own Responses (FUG-0005, D-377)", () => {
  it("lists nothing as exactly an empty list in the public frame", async () => {
    const { config } = await world();
    const a = value(fugue.myResponses([], NOW, config));
    expect(a.body).toEqual({ responses: [] });
    expect(a.licence).toBeDefined();
  });

  it("refuses a row that carries a Disposition, naming no value", async () => {
    const { config } = await world();
    const rows = [{ reference: "a", post: "first-post", arrived: NOW, handled: false, disposition: "dropped" }] as unknown as fugue.MyResponseWire[];
    const e = errorOf(fugue.myResponses(rows, NOW, config));
    expect(e.type).toBe("WireShape");
    expect(JSON.stringify(e)).not.toContain("dropped");
  });

  it("lists rows from listingSince on, newest first, and none before it", async () => {
    const { config } = await world();
    const since = value(fugue.listingSince(NOW, config));
    const rows = [
      { reference: "a", post: "first-post", arrived: since, handled: false },
      { reference: "b", post: "first-post", arrived: NOW - 10, handled: true },
      { reference: "old", post: "first-post", arrived: since - 86_400, handled: false },
    ];
    const listed = value(fugue.myResponses(rows, NOW, config)).body.responses;
    expect(listed.map((r) => [r.reference, r.state])).toEqual([
      ["b", "seen"],
      ["a", "received"],
    ]);
  });

  it("answers a withdrawal with the same fixed wording every time", async () => {
    const { config } = await world();
    expect(value(fugue.withdrawn(config))).toEqual(value(fugue.withdrawn(config)));
  });
});

describe("security: Fugue's two keys (FU-218)", () => {
  it("refuses a cursor key whose bytes equal the duplicate-key key's: SameKeyBytes", () => {
    const same = { current: { kid: "k2", secret: DUPLICATE_KEY_SECRET }, accepted: [] };
    expect(errorOf(createKeys(DUPLICATE_KEY_SECRET, same))).toEqual({ type: "SameKeyBytes" });
    const accepted = { current: CURSOR_KEYS.current, accepted: [{ kid: "k1", secret: DUPLICATE_KEY_SECRET }] };
    expect(errorOf(createKeys(DUPLICATE_KEY_SECRET, accepted))).toEqual({ type: "SameKeyBytes" });
  });

  it("refuses two cursor keys with equal bytes under different kids: SameKeyBytes", () => {
    const twice = { current: CURSOR_KEYS.current, accepted: [{ kid: "k1", secret: CURSOR_KEYS.current.secret }] };
    expect(errorOf(createKeys(DUPLICATE_KEY_SECRET, twice))).toEqual({ type: "SameKeyBytes" });
  });

  it("refuses a secret that isn't 32 bytes of unpadded base64url, without echoing it", () => {
    const short = secret("synthetic-fugue-short-secret-k01").slice(0, 40);
    for (const bad of [short, `${DUPLICATE_KEY_SECRET.slice(0, -1)}*`]) {
      const r = createKeys(bad, CURSOR_KEYS);
      expect(errorOf(r).type).toBe("WireShape");
      expect(JSON.stringify(r)).not.toContain(bad);
    }
  });

  it("gives a handle with no getter: nothing reachable from it holds a secret", () => {
    const keys = value(createKeys(DUPLICATE_KEY_SECRET, CURSOR_KEYS));
    expect(Object.keys(keys)).toEqual([]);
    for (const v of reachable(keys)) {
      if (typeof v === "string") for (const s of SECRETS) expect(v).not.toContain(s);
    }
  });
});

// -------------------------------------------------------------- moderation

describe("security: moderation, one gate per moderate (D-114)", () => {
  it("gives MalformedInput when the gate is skipped: no handle, or a forged one", async () => {
    const w = await world();
    const gate = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
    for (const fake of [undefined, null, {}, { ...gate }, Object.create(gate) as object, new Proxy(gate, {})]) {
      expect(errorOf(moderate(fake as ModerationGate, VERIFIED_KEY, SAFE, CONSTRUCTIVE))).toEqual({ type: "MalformedInput" });
    }
    // The real gate was never spent by the forgeries.
    expect(value(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE)).disposition).toBe("collected");
  });

  it("gives MalformedInput for a gate used a second time", async () => {
    const w = await world();
    const gate = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
    value(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE));
    expect(errorOf(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE))).toEqual({ type: "MalformedInput" });
  });

  it("decides on the facts the gate saw: changing the caller's facts afterwards changes nothing", async () => {
    const w = await world();
    const facts = structuredClone(MUTED_FACTS);
    const { run_models, gate } = value(moderationGate(facts, VERIFIED_KEY, w.config));
    expect(run_models).toBe(false);
    facts.muted = false;
    const d = value(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE));
    expect(d.disposition).toBe("dropped");
    expect(d.reason).toBe("muted");
  });

  it("gives the gate's own Disposition after a Skip, never Collected, even with real model outputs", async () => {
    const w = await world();
    const { run_models, gate } = value(moderationGate(MUTED_FACTS, VERIFIED_KEY, w.config));
    expect(run_models).toBe(false);
    const d = value(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE));
    expect(d.disposition).not.toBe("collected");
  });

  it("answers only whether to run the models: the gate answer has no token", async () => {
    const w = await world();
    const answer = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config));
    expect(Object.keys(answer).sort()).toEqual(["gate", "run_models"]);
    expect(Object.keys(answer.gate)).toEqual([]);
  });

  it("refuses a gate made for another sender_key: GateMismatch and no Decision", async () => {
    const w = await world();
    const gate = value(moderationGate(OPEN_FACTS, OTHER_KEY, w.config)).gate;
    expect(errorOf(moderate(gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE))).toEqual({ type: "GateMismatch" });
  });

  it("refuses a sender_key that isn't well-formed: WireShape, even when both are the same string", async () => {
    const w = await world();
    expect(errorOf(moderationGate(OPEN_FACTS, "garbage", w.config))).toEqual({ type: "WireShape", detail: { path: "sender_key" } });
    const gate = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate;
    expect(errorOf(moderate(gate, "garbage", SAFE, CONSTRUCTIVE))).toEqual({ type: "WireShape", detail: { path: "sender_key" } });
  });

  it("treats a model output over its cap as missing, which the core Holds", async () => {
    const w = await world();
    const bigSafety = SAFE + " ".repeat(L.bytes.moderate?.safety ?? 0);
    const bigSorter = CONSTRUCTIVE + " ".repeat(L.bytes.moderate?.sorter ?? 0);
    const over = value(moderate(value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate, VERIFIED_KEY, bigSafety, bigSorter));
    const none = value(moderate(value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config)).gate, VERIFIED_KEY));
    expect(over).toEqual(none);
    expect(over.disposition).toBe("held");
  });

  it("exposes no decide, check_safety, check_sorter or ModelsAllowed, in the package or the raw glue", () => {
    for (const name of ["decide", "checkSafety", "checkSorter", "ModelsAllowed", "beforeModels"]) expect(name in fugue).toBe(false);
    for (const name of ["decide", "check_safety", "check_sorter", "ModelsAllowed", "before_models"]) expect(name in raw).toBe(false);
  });
});

// ------------------------------------------------------------------ latest

describe("security: latest, two phases and a one-shot query (FU-219)", () => {
  it("gives MalformedInput and no page for a query handle reused, forged or missing", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    for (const fake of [undefined, {}, { ...q.query }, Object.create(q.query) as object, new Proxy(q.query, {})]) {
      expect(errorOf(latestPage(fake as LatestQuery, [], w.index, [], []))).toEqual({ type: "MalformedInput" });
    }
    value(latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1)));
    expect(errorOf(latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1)))).toEqual({ type: "MalformedInput" });
  });

  it("issues the next cursor at phase one's now: latestPage takes no now of its own", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const page = value(latestPage(q.query, [4, 3, 2, 1].map(noteEntry), w.index, [], await noteRows(4, 3, 2, 1)));
    const cursor = page.body.cursor ?? "";
    expect(cursor).not.toBe("");
    // The fixture config's cursor lifetime is an hour: the cursor is good
    // until NOW + 3600 and restarts after, so it was issued at NOW.
    expect(value(latestQuery(cursor, NOW + 3600, "staging", w.keys, w.config)).restarted).toBe(false);
    expect(value(latestQuery(cursor, NOW + 3601, "staging", w.keys, w.config)).restarted).toBe(true);
  });

  it("restarts for a cursor over its cap, as the core does with an unreadable one", async () => {
    const w = await world();
    const big = "A".repeat((L.bytes.latest_query?.cursor ?? 0) + 1);
    const a = value(latestQuery(big, NOW, "staging", w.keys, w.config));
    const b = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    expect({ range: a.range, limit: a.limit, restarted: a.restarted }).toEqual({ range: b.range, limit: b.limit, restarted: b.restarted });
  });
});

// -------------------------------------------------------------------- caps

describe("security: every argument is checked before it is copied into WASM", () => {
  it("refuses an over-length fetched array before JSON.stringify is called", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const max = L.items.latest_page?.["page.fetched"] ?? 0;
    const fetched = Array.from({ length: max + 1 }, (_, i) => noteEntry(i + 1));
    const stringify = vi.spyOn(JSON, "stringify");
    expect(errorOf(latestPage(q.query, fetched, w.index, [], []))).toEqual({ type: "TooLarge", detail: { path: "page.fetched" } });
    expect(stringify).not.toHaveBeenCalled();
  });

  it("gives each over-cap wire TooLarge with its path only", async () => {
    const w = await world();
    const pad = (n: number | undefined) => "x".repeat(n ?? 0);
    expect(errorOf(moderationGate({ ...OPEN_FACTS, pad: pad(L.bytes.moderation_gate?.facts) } as never, VERIFIED_KEY, w.config))).toEqual({
      type: "TooLarge",
      detail: { path: "facts" },
    });
    expect(errorOf(fugue.responseLimits({ subject: pad(L.bytes.response_limits?.sender_wire) }, { post_hour: 0, post_day: 0, all_hour: 0, all_day: 0 }, 0, w.config))).toEqual({
      type: "TooLarge",
      detail: { path: "sender_wire" },
    });
    expect(errorOf(fugue.reactionTallies({ verified: { [pad(L.bytes.reaction_tallies?.counts)]: 1 }, web: {} }))).toEqual({
      type: "TooLarge",
      detail: { path: "counts" },
    });
    expect(errorOf(createKeys(`${pad(L.bytes.Keys?.duplicate_key_secret)}x`, CURSOR_KEYS))).toEqual({ type: "TooLarge", detail: { path: "duplicate_key_secret" } });
  });

  it("gives acceptResponse's over-cap postText and over-cap text each the error for that argument", async () => {
    const w = await world();
    const byPost = acceptResponse(w.index, "first-post", over(L.bytes.accept_response?.post_text ?? 0), responseText("Hi."), VERIFIED_SENDER, "person_confirmed", w.keys, w.config);
    const byText = acceptResponse(w.index, "first-post", FIRST_POST, over(L.bytes.accept_response?.text ?? 0), VERIFIED_SENDER, "person_confirmed", w.keys, w.config);
    // A Post over its cap is the core's own too_large, as checkPost gives it; a
    // Response over its cap is the core's, with the hint the reader sees.
    expect(errorOf(byPost)).toEqual(errorOf(checkPost(over(L.bytes.check_post?.text ?? 0))));
    expect(errorOf(byText)).toEqual((JSON.parse(raw.oversized("accept_response", "text")) as { error: unknown }).error);
    expect(errorOf(byPost)).not.toEqual(errorOf(byText));
    expect(rules(byText)).toEqual(["too_large"]);
  });

  it("counts UTF-8 bytes, as Rust does: a multi-byte string under the cap in characters is over it in bytes", async () => {
    const w = await world();
    const cap = L.bytes.check_note?.text ?? 0;
    const text = "é".repeat(Math.floor(cap / 2) + 1);
    expect(text.length).toBeLessThan(cap);
    expect(rules(checkNote(text, w.config))).toEqual(["too_large"]);
  });

  it("refuses a lone surrogate and wrong JS types with MalformedInput, and the isolate keeps serving", async () => {
    const w = await world();
    expect(errorOf(checkPost("x\uD800")).type).toBe("MalformedInput");
    expect(errorOf(checkNote(42 as unknown as string, w.config)).type).toBe("MalformedInput");
    expect(errorOf(reactionChange(undefined, null as unknown as string)).type).toBe("MalformedInput");
    expect(errorOf(moderationGate({ ...OPEN_FACTS, x: "\uDC00" } as never, VERIFIED_KEY, w.config)).type).toBe("MalformedInput");
    expect(errorOf(fugue.duplicateKeyExpired(1.5, NOW, w.config)).type).toBe("MalformedInput");
    expect(errorOf(fugue.floodStep({ on: false, alert_sent: false }, -1, w.config)).type).toBe("MalformedInput");
    expect(value(acceptPost(w.index, "first-post", FIRST_POST)).slug).toBe("first-post");
  });

  it("refuses a wire with an unknown field, a float or a negative number: WireShape with its path and no echo", async () => {
    const w = await world();
    const secretish = "SECRETVALUE";
    for (const facts of [
      { ...OPEN_FACTS, [secretish]: 1 },
      { ...OPEN_FACTS, drops_in_window: 1.5 },
      { ...OPEN_FACTS, drops_in_window: -1 },
      { ...OPEN_FACTS, drops_in_window: 2 ** 64 },
    ]) {
      const r = moderationGate(facts as never, VERIFIED_KEY, w.config);
      expect(errorOf(r)).toEqual({ type: "WireShape", detail: { path: "facts" } });
      expect(JSON.stringify(r)).not.toContain(secretish);
    }
  });

  it("passes request text into Rust unchanged: the package never JSON.parses it", async () => {
    const w = await world();
    const parse = vi.spyOn(JSON, "parse");
    value(acceptPost(w.index, "first-post", FIRST_POST));
    value(acceptResponse(w.index, "first-post", FIRST_POST, responseText("Hi."), VERIFIED_SENDER, "person_confirmed", w.keys, w.config));
    value(reactionChange(undefined, JSON.stringify({ reaction: "useful" })));
    for (const [text] of parse.mock.calls) expect(String(text).startsWith('{"ok":')).toBe(true);
    expect(parse).toHaveBeenCalled();
  });

  it("never logs what it is given", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const w = await world();
    checkPost("{not json");
    acceptResponse(w.index, "first-post", FIRST_POST, "{bad", VERIFIED_SENDER, "person_confirmed", w.keys, w.config);
    createKeys("not-a-secret", CURSOR_KEYS);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------- stale Posts (P)

describe("security: a Post version absent from a newer index (a stale Post after unpublish)", () => {
  it("is refused by every call that re-accepts the Post", async () => {
    const w = await world();
    const vote = JSON.stringify({ poll: "favourite", choice: "code" });
    expect(rules(acceptPost(w.newer, "first-post", FIRST_POST))).toEqual(["not_listed"]);
    expect(rules(publicPost(w.newer, "first-post", FIRST_POST, NO_ANSWERS, w.config))).toEqual(["not_listed"]);
    expect(rules(acceptResponse(w.newer, "first-post", FIRST_POST, responseText("Hi."), VERIFIED_SENDER, "person_confirmed", w.keys, w.config))).toEqual(["not_listed"]);
    expect(rules(voteChange(w.newer, "first-post", FIRST_POST, undefined, vote))).toEqual(["not_listed"]);
    expect(rules(pollTallies(w.newer, "first-post", FIRST_POST, "favourite", { verified: {}, web: {} }))).toEqual(["not_listed"]);
    expect(rules(textMarkdown(w.newer, "first-post", FIRST_POST))).toEqual(["not_listed"]);
    // The older index still lists it.
    expect(value(acceptPost(w.index, "first-post", FIRST_POST)).slug).toBe("first-post");
  });
});

// ------------------------------------------------------------- feedAppend

describe("security: feedAppend appends only what the index lists and the log doesn't hold", () => {
  it("gives the core's feed_tail_after_now for a tail later than now", async () => {
    const w = await world();
    expect(rules(feedAppend(w.index, [], [], [], { seq: 1, feed_time: NOW + 1 }, NOW))).toEqual(["feed_tail_after_now"]);
  });

  it("doesn't append a Post again whose pair is logged", async () => {
    const w = await world();
    const entries = value(feedAppend(w.index, [{ slug: "first-post", feed_revision: 2 }], [], [], undefined, NOW));
    expect(entries.map((e) => e.item)).toEqual([{ kind: "post", slug: "second-post", feed_revision: 1, generation: 3 }]);
    const both = [
      { slug: "first-post", feed_revision: 2 },
      { slug: "second-post", feed_revision: 1 },
    ];
    expect(value(feedAppend(w.index, both, [], [], undefined, NOW))).toEqual([]);
  });

  it("refuses a logged pair the index doesn't hold, one for an older feed_revision, or one given twice", async () => {
    const w = await world();
    expect(errorOf(feedAppend(w.index, [{ slug: "third-post", feed_revision: 1 }], [], [], undefined, NOW))).toEqual({ type: "WireShape", detail: { path: "logged[0]" } });
    expect(errorOf(feedAppend(w.index, [{ slug: "first-post", feed_revision: 1 }], [], [], undefined, NOW))).toEqual({ type: "WireShape", detail: { path: "logged[0]" } });
    const twice = [
      { slug: "first-post", feed_revision: 2 },
      { slug: "first-post", feed_revision: 2 },
    ];
    expect(errorOf(feedAppend(w.index, twice, [], [], undefined, NOW))).toEqual({ type: "WireShape", detail: { path: "logged[1]" } });
  });

  it("refuses logged pairs given without an index", () => {
    expect(errorOf(feedAppend(undefined, [{ slug: "first-post", feed_revision: 2 }], [], [], undefined, NOW))).toEqual({ type: "MalformedInput" });
  });

  it("refuses a logged array of more pairs than an index can list, before JSON.stringify is called", async () => {
    const w = await world();
    const max = L.items.feed_append?.logged ?? 0;
    const logged = Array.from({ length: max + 1 }, () => ({ slug: "first-post", feed_revision: 2 }));
    const stringify = vi.spyOn(JSON, "stringify");
    expect(errorOf(feedAppend(w.index, logged, [], [], undefined, NOW))).toEqual({ type: "TooLarge", detail: { path: "logged" } });
    expect(stringify).not.toHaveBeenCalled();
  });

  it("refuses more Notes than one call takes (WIRE_APPEND_ITEMS), before JSON.stringify is called", async () => {
    const w = await world();
    const max = L.items.feed_append?.notes ?? 0;
    const notes = Array.from({ length: max + 1 }, (_, i) => ({ id: `n${i}`, at: NOW - 10 }));
    const stringify = vi.spyOn(JSON, "stringify");
    expect(errorOf(feedAppend(w.index, [], notes, [], undefined, NOW))).toEqual({ type: "TooLarge", detail: { path: "notes" } });
    expect(stringify).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------- featured rows

describe("security: the featured-row ceiling (FU-357)", () => {
  it("refuses publicPost and featuredList over it with TooLarge, before JSON.stringify, and no partial answer", async () => {
    const w = await world();
    const max = L.items.public_post?.["answers.featured"] ?? 0;
    expect(L.items.featured_list?.rows).toBe(max);
    const rows = Array.from({ length: max + 1 }, () => row("A useful thought."));
    const stringify = vi.spyOn(JSON, "stringify");
    const p = publicPost(w.index, "first-post", FIRST_POST, { ...NO_ANSWERS, featured: rows }, w.config);
    const f = featuredList(rows, w.config);
    expect(stringify).not.toHaveBeenCalled();
    expect(errorOf(p)).toEqual({ type: "TooLarge", detail: { path: "answers.featured" } });
    expect(errorOf(f)).toEqual({ type: "TooLarge", detail: { path: "rows" } });
  });

  it("takes exactly the ceiling", async () => {
    const w = await world();
    const max = L.items.featured_list?.rows ?? 0;
    const rows = Array.from({ length: max }, () => row("A useful thought."));
    expect(value(featuredList(rows, w.config)).body.featured).toHaveLength(max);
  });
});

// ----------------------------------------------------------------- handles

/** Object.create, spread and Proxy copies of `real`. */
function forgeries(real: object): object[] {
  return [{}, { ...real }, Object.create(real) as object, Object.create(Object.getPrototypeOf(real) as object) as object, new Proxy(real, {})];
}

/** Every call that takes a handle of `kind`, with `h` in its place. */
function callsWith(w: World, kind: "config" | "index" | "keys", h: unknown): (() => { ok: boolean; error?: { type: string } })[] {
  const config = (kind === "config" ? h : w.config) as FugueConfig;
  const index = (kind === "index" ? h : w.index) as PostIndex;
  const keys = (kind === "keys" ? h : w.keys) as FugueKeys;
  const both = [
    () => latestQuery(undefined, NOW, "staging", keys, config),
    () => acceptResponse(index, "first-post", FIRST_POST, responseText("Hi."), CHAT_SENDER, "chat_send_card", keys, config),
  ];
  if (kind === "config") return [() => checkNote(NOTE_TEXT, config), () => fugue.notFound(config), () => fugue.latestEmpty(config), ...both];
  if (kind === "index") return [() => acceptPost(index, "first-post", FIRST_POST), () => fugue.nextIndexGeneration(index), both[1]!];
  return both;
}

describe("security: a handle the package didn't make", () => {
  it.each(["config", "index", "keys"] as const)("gives MalformedInput for a forged, copied, spread or proxied %s handle", async (kind) => {
    const w = await world();
    const real = kind === "config" ? w.config : kind === "index" ? w.index : w.keys;
    for (const fake of forgeries(real)) {
      const got = callsWith(w, kind, fake).map((c) => {
        const r = c();
        return r.ok ? "accepted" : r.error?.type;
      });
      expect(got.every((g) => g === "MalformedInput")).toBe(true);
    }
    // The real handles still answer.
    expect(callsWith(w, kind, real).every((c) => c().ok)).toBe(true);
  });

  it("can't be changed: handles and returned values are frozen all the way down", async () => {
    const w = await world();
    for (const h of [w.config, w.index, w.keys]) expect(Object.isFrozen(h)).toBe(true);
    expect(Object.isFrozen(w.index.index)).toBe(true);
    expect(Object.isFrozen(w.index.index.posts[0])).toBe(true);
    const post = value(acceptPost(w.index, "first-post", FIRST_POST));
    expect(Object.isFrozen(post.blocks[0])).toBe(true);
  });

  it("has no constructor to reach: every reachable constructor makes only values every call refuses", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const g = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config));
    const ctors = constructorsReachable(w.config, w.index, w.keys, w.indexKeys, q, g);
    // A returned value's prototype is Object.prototype: its constructor is Object.
    expect(ctors).toEqual([Object]);
    const made = [Reflect.construct(Object, []), Reflect.construct(Object, [w.config])] as object[];
    for (const fake of made.filter((m) => m !== w.config)) {
      for (const kind of ["config", "index", "keys"] as const) {
        expect(callsWith(w, kind, fake).every((c) => c().error?.type === "MalformedInput")).toBe(true);
      }
    }
  });

  it("reaches no raw WASM handle, Live or secret from anything any export returns", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const g = value(moderationGate(OPEN_FACTS, VERIFIED_KEY, w.config));
    const accepted = value(acceptResponse(w.index, "first-post", FIRST_POST, responseText("Hi."), CHAT_SENDER, "chat_send_card", w.keys, w.config));
    const page = latestPage(q.query, [noteEntry(1)], w.index, [], await noteRows(1));
    const roots: unknown[] = [w.config, w.index, w.newer, w.keys, w.indexKeys, q, g, accepted, page, moderate(g.gate, VERIFIED_KEY, SAFE, CONSTRUCTIVE)];
    // And every other export, called with what it takes.
    for (const [name, f] of Object.entries(fugue)) {
      if (typeof f !== "function" || name === "moderate" || name === "latestPage") continue;
      roots.push((f as (...a: unknown[]) => unknown)(w.index, "first-post", FIRST_POST, NO_ANSWERS, w.config));
      roots.push((f as (...a: unknown[]) => unknown)(w.config));
    }
    const all = roots.flatMap((r) => reachable(r));
    expect(all.length).toBeGreaterThan(20);
    for (const v of all) {
      const isRaw =
        v instanceof raw.Config || v instanceof raw.Index || v instanceof raw.Keys || v instanceof raw.IndexKeys || v instanceof raw.PageTexts || v instanceof Live;
      const hasPointer = v !== null && typeof v === "object" && "__wbg_ptr" in v;
      expect(isRaw || hasPointer).toBe(false);
      if (typeof v === "string") for (const s of SECRETS) expect(v).not.toContain(s);
    }
  });
});

describe("security: a Worker that imports the raw WASM bindings", () => {
  it("can't: the package exports only its checked API", async () => {
    const path = "@polyphony/fugue/wasm/fugue_wasm.js";
    await expect(import(/* @vite-ignore */ path)).rejects.toThrow();
  });
});
