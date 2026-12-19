// FUG-0005 PR 3: fugue.react and fugue.vote. Each reader has one Reaction
// per Post and one Vote per Poll, replaced by the next one, with the
// counts coming back; the limit sits before any write; the sender is the
// claims' Subject, never an argument. Also FU-366: Votes left over from a
// revision that dropped a Poll or a choice never break fugue.read.
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG } from "./fixtures/config.ts";
import { CHAT_SUBJECT, FakeQueue, SENDER_KEY, asReader, asReaderLogged, publishAnswerable, readerFugue } from "./fixtures/respond.ts";
import { DB, MANIFEST, PROMPT_AND_POLL, body, call, count, fugueWith, now, postText, publish, reset } from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

const OTHER = `${"B".repeat(42)}A`;
const THIRD = `${"D".repeat(42)}A`;

type ReactionsAnswer = { post: string; reactions: { verified: Record<string, number>; web: Record<string, number> } };
type PollAnswer = { post: string; poll: string; tallies: { verified: Record<string, number>; web: Record<string, number> } };

type Framed<T> = { body: T; licence: unknown; about: unknown; source: unknown };
const FRAME = { licence: CONFIG.frame.licence, about: CONFIG.frame.about, source: CONFIG.frame.source };

/** The answer's body, inside the public frame. */
function inner<T>(r: Parameters<typeof body>[0]): T {
  return body<Framed<T>>(r).body;
}

function m() {
  return readerFugue(new FakeQueue());
}

async function seedSends(n: number, kind: string, at = now()): Promise<void> {
  const stmt = DB.prepare("INSERT INTO sends (kind, sender_key, post, at) VALUES (?1, ?2, 'first-post', ?3)");
  if (n > 0) await DB.batch(Array.from({ length: n }, () => stmt.bind(kind, SENDER_KEY, at)));
}

describe("fugue.react and fugue.vote in the manifest", () => {
  it("each requires fugue:respond, is idempotent, not destructive, and has a closed schema with no Subject or sender", () => {
    for (const name of ["fugue.react", "fugue.vote"]) {
      const t = MANIFEST.tools.find((x) => x.name === name);
      expect(t?.required_scope).toBe("fugue:respond");
      expect(t?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
      const props = Object.keys((t?.input_schema as { properties?: object } | undefined)?.properties ?? {});
      expect(props.length).toBeGreaterThan(0);
      expect(props.some((p) => /subject|sender/.test(p))).toBe(false);
    }
  });
});

describe("acceptance: given a Subject's Reaction or Vote, when they send another", () => {
  it("then the Reaction replaces the first and the Post's counts come back, verified apart", async () => {
    await publishAnswerable();
    const f = m();
    const first = await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" });
    expect(inner<ReactionsAnswer>(first)).toEqual({ post: "first-post", reactions: { verified: { useful: 1 }, web: {} } });
    await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" }, { subject: OTHER });
    const moved = await asReader(f, "fugue.react", { post: "first-post", reaction: "disagree" });
    expect(inner<ReactionsAnswer>(moved).reactions).toEqual({ verified: { disagree: 1, useful: 1 }, web: {} });
    expect(await count("reactions")).toBe(2);
    const row = await DB.prepare("SELECT sender_key, verified, reaction FROM reactions WHERE sender_key = ?1").bind(SENDER_KEY).first();
    expect(row).toEqual({ sender_key: SENDER_KEY, verified: 1, reaction: "disagree" });
  });

  it("then the Vote replaces the first and that Poll's counts come back", async () => {
    await publishAnswerable();
    const f = m();
    expect(inner<PollAnswer>(await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "intro" }))).toEqual({
      post: "first-post",
      poll: "favourite",
      tallies: { verified: { intro: 1 }, web: {} },
    });
    const moved = await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" });
    expect(inner<PollAnswer>(moved).tallies).toEqual({ verified: { code: 1 }, web: {} });
    expect(await count("votes")).toBe(1);
  });

  it("then each answer is in the public frame: licence, about and source (D-119)", async () => {
    await publishAnswerable();
    const f = m();
    for (const r of [
      await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" }),
      await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" }),
    ]) {
      const { licence, about, source } = body<Framed<unknown>>(r);
      expect({ licence, about, source }).toEqual(FRAME);
    }
  });

  it("then the same Reaction again changes nothing and still answers the counts", async () => {
    await publishAnswerable();
    const f = m();
    await asReader(f, "fugue.react", { post: "first-post", reaction: "more_please" });
    const again = await asReaderLogged(f, "fugue.react", { post: "first-post", reaction: "more_please" });
    expect(inner<ReactionsAnswer>(again.result).reactions).toEqual({ verified: { more_please: 1 }, web: {} });
    expect(again.line).toMatchObject({ outcome: "ok", reason: "unchanged" });
    expect(await count("reactions")).toBe(1);
  });

  it("then fugue.read shows the new counts", async () => {
    await publishAnswerable();
    const f = m();
    await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" });
    await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" });
    const read = body<{ body: { reactions?: unknown; polls?: unknown } }>(await call(fugueWith(), "fugue.read", { slug: "first-post" }));
    expect(read.body.reactions).toEqual({ verified: { useful: 1 }, web: {} });
    expect(read.body.polls).toEqual({ favourite: { verified: { code: 1 }, web: {} } });
  });
});

describe("security: given many Votes from one Subject in a burst, when counted", () => {
  it("then the Poll moves by at most one vote for that Subject", async () => {
    await publishAnswerable();
    const f = m();
    const choices = ["intro", "code"];
    await Promise.all(Array.from({ length: 20 }, (_, i) => asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: choices[i % 2] })));
    expect(await count("votes")).toBe(1);
    const read = body<{ body: { polls: Record<string, { verified: Record<string, number> }> } }>(await call(fugueWith(), "fugue.read", { slug: "first-post" }));
    const total = Object.values(read.body.polls["favourite"]?.verified ?? {}).reduce((a, b) => a + b, 0);
    expect(total).toBe(1);
  });
});

describe("security: given a sender over the Reactions-and-Votes hourly limit, when they react or vote", () => {
  it("then the fixed slow-down refusal, nothing written, and the reservation released, Reactions and Votes counted together", async () => {
    await publishAnswerable();
    const f = m();
    await seedSends(CONFIG.limits.tally_per_hour - 5, "reaction");
    await seedSends(5, "vote");
    const sendsBefore = await count("sends");
    const r = await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" });
    const v = await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" });
    expect(r).toMatchObject({ kind: "err", code: "unavailable" });
    expect(v).toEqual(r);
    expect(r.kind === "err" && r.message).not.toMatch(/hour|day|reaction|vote|limit|\d/i);
    expect(await count("reactions")).toBe(0);
    expect(await count("votes")).toBe(0);
    expect(await count("sends")).toBe(sendsBefore);
    // Another sender isn't limited.
    expect((await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" }, { subject: OTHER })).kind).toBe("ok");
  });

  it("then sends older than the hour don't count", async () => {
    await publishAnswerable();
    await seedSends(CONFIG.limits.tally_per_hour, "vote", now() - 3600);
    expect((await asReader(m(), "fugue.react", { post: "first-post", reaction: "useful" })).kind).toBe("ok");
  });

  it("then a refused Reaction or Vote reserves nothing", async () => {
    await publishAnswerable();
    const f = m();
    const r = await asReader(f, "fugue.react", { post: "first-post", reaction: "love" });
    expect(r).toMatchObject({ kind: "err", code: "invalid_arguments" });
    expect(r.kind === "err" && r.message).toMatch(/^The Reaction was not accepted\. Nothing was stored\./);
    for (const args of [
      { post: "first-post", poll: "other", choice: "code" },
      { post: "first-post", poll: "favourite", choice: "outro" },
    ]) {
      const v = await asReader(f, "fugue.vote", args);
      expect(v).toMatchObject({ kind: "err", code: "invalid_arguments" });
      expect(v.kind === "err" && v.message).toMatch(/^The Vote was not accepted\. Nothing was stored\./);
    }
    expect(await count("sends")).toBe(0);
    expect(await count("reactions")).toBe(0);
    expect(await count("votes")).toBe(0);
  });
});

const INTERNAL = { kind: "err", code: "internal", message: "internal" };

/** D1 whose batches fail, or whose single-statement reads and writes fail too. */
function failingDb(alsoStatements = false) {
  return new Proxy(DB, {
    get(t, p) {
      if (p === "batch") return async () => Promise.reject(new Error("D1 unavailable"));
      if (alsoStatements && p === "prepare") {
        return (sql: string) => {
          const stmt = t.prepare(sql);
          if (!/reactions|votes|sends/.test(sql)) return stmt;
          const fail = async () => Promise.reject(new Error("D1 unavailable"));
          return { bind: () => ({ first: fail, all: fail, run: fail }) };
        };
      }
      const v = Reflect.get(t, p, t) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

describe("given D1 failing", () => {
  it("when the reservation or the write fails, then internal and nothing written", async () => {
    await publishAnswerable();
    const f = readerFugue(new FakeQueue(), { DB: failingDb() });
    expect(await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" })).toEqual(INTERNAL);
    expect(await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" })).toEqual(INTERNAL);
    expect(await count("reactions")).toBe(0);
    expect(await count("votes")).toBe(0);
  });

  it("when reading the sender's earlier Reaction or Vote fails, then internal, not the fixed refusal", async () => {
    await publishAnswerable();
    const f = readerFugue(new FakeQueue(), { DB: failingDb(true) });
    expect(await asReader(f, "fugue.react", { post: "first-post", reaction: "useful" })).toEqual(INTERNAL);
    expect(await asReader(f, "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" })).toEqual(INTERNAL);
  });
});

describe("security: who sends", () => {
  it("given claims without fugue:respond, then the fixed refusal and nothing written", async () => {
    await publishAnswerable();
    for (const [tool, args] of [
      ["fugue.react", { post: "first-post", reaction: "useful" }],
      ["fugue.vote", { post: "first-post", poll: "favourite", choice: "code" }],
    ] as const) {
      expect(await asReader(m(), tool, args, { scopes: ["fugue:read"] })).toEqual(REFUSED);
    }
    expect(await count("sends")).toBe(0);
  });

  it("given the reserved chat Subject, then the fixed refusal with refused_chat in the log, nothing written", async () => {
    await publishAnswerable();
    const { result, line } = await asReaderLogged(m(), "fugue.react", { post: "first-post", reaction: "useful" }, { subject: CHAT_SUBJECT });
    expect(result).toEqual(REFUSED);
    expect(line).toMatchObject({ outcome: "refused", reason: "refused_chat" });
    const vote = await asReaderLogged(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" }, { subject: CHAT_SUBJECT });
    expect(vote.result).toEqual(REFUSED);
    expect(await count("reactions")).toBe(0);
    expect(await count("votes")).toBe(0);
  });

  it("given a caller naming a Subject or sender in the arguments, then the closed schema refuses it", async () => {
    await publishAnswerable();
    for (const extra of [{ subject: OTHER }, { sender_key: SENDER_KEY }, { verified: true }]) {
      expect(await asReader(m(), "fugue.react", { post: "first-post", reaction: "useful", ...extra })).toMatchObject({ kind: "err", code: "invalid_arguments" });
      expect(await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "code", ...extra })).toMatchObject({ kind: "err", code: "invalid_arguments" });
    }
    expect(await count("sends")).toBe(0);
  });

  it("for a Post that isn't published, then the core's not-found answer and nothing written", async () => {
    await publishAnswerable();
    const notFound = await call(fugueWith(), "fugue.read", { slug: "no-such-post" });
    expect(await asReader(m(), "fugue.react", { post: "no-such-post", reaction: "useful" })).toEqual(notFound);
    expect(await asReader(m(), "fugue.vote", { post: "no-such-post", poll: "favourite", choice: "code" })).toEqual(notFound);
    expect(await count("sends")).toBe(0);
  });

  it("logs one line per call and never the slug, Poll or choice", async () => {
    await publishAnswerable();
    const a = await asReaderLogged(m(), "fugue.react", { post: "first-post", reaction: "useful" });
    const b = await asReaderLogged(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "intro" });
    for (const raw of [a.raw, b.raw]) {
      expect(raw).not.toMatch(/first-post|favourite|intro|useful/);
    }
  });
});

describe("FU-366: given Votes for a Poll or choice a later revision removed", () => {
  const withoutPoll = postText("first-post", 2, "Some plain words, revised.");
  const fewerChoices = postText("first-post", 2, "Some plain words, revised.", [
    { ...PROMPT_AND_POLL[1], choices: [{ id: "code", label: "The code" }, { id: "outro", label: "The ending" }] },
  ]);

  it("when fugue.read is called on a revision without the Poll, then it answers ok and ignores those Votes", async () => {
    await publishAnswerable();
    await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "intro" });
    await publish(2, [{ text: withoutPoll, slug: "first-post", revision: 2 }]);
    const r = await call(fugueWith(), "fugue.read", { slug: "first-post" });
    expect(r.kind).toBe("ok");
    expect(body<{ body: { polls?: unknown } }>(r).body.polls ?? {}).toEqual({});
  });

  it("when a choice is gone, then fugue.read leaves its Votes out, and the sender's next Vote replaces the stale one", async () => {
    await publishAnswerable();
    await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "intro" });
    await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" }, { subject: OTHER });
    await publish(2, [{ text: fewerChoices, slug: "first-post", revision: 2 }]);
    const read = await call(fugueWith(), "fugue.read", { slug: "first-post" });
    expect(body<{ body: { polls: unknown } }>(read).body.polls).toEqual({ favourite: { verified: { code: 1 }, web: {} } });
    const v = await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "code" });
    expect(inner<PollAnswer>(v).tallies).toEqual({ verified: { code: 2 }, web: {} });
    // A third sender's Vote for the gone choice is refused.
    expect(await asReader(m(), "fugue.vote", { post: "first-post", poll: "favourite", choice: "intro" }, { subject: THIRD })).toMatchObject({ kind: "err", code: "invalid_arguments" });
  });
});
