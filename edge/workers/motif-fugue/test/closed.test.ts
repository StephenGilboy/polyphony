// FUG-0011 (drift 3, D-389): readers' Responses closed. FUGUE_RESPONSES is
// `open` only when it says exactly that; closed, the five fugue:respond
// Tools answer one fixed refusal before a sender is parsed or any storage
// is touched, and the log line carries no Subject, argument or text.
// Reading and the Owner's Tools behave the same open or closed.
import { beforeEach, describe, expect, it } from "vitest";
import { RESPOND_TOOLS } from "../src/domain/manifest.ts";
import { CLOSED } from "../src/domain/respond.ts";
import { CHAT_SUBJECT, FakeQueue, asReader, asReaderLogged, publishAnswerable, readerFugue, response } from "./fixtures/respond.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, POSTS, READ_TOOLS, base, body, call, count, fugueClaims, postText, reset } from "./fixtures/world.ts";
import { callAs, received, sign } from "./helpers.ts";

beforeEach(reset);

const ARGS: Record<string, unknown> = {
  "fugue.respond": response(),
  "fugue.react": { post: "first-post", reaction: "useful" },
  "fugue.vote": { post: "first-post", poll: "favourite", choice: "code" },
  "fugue.my_responses": {},
  "fugue.withdraw": { reference: "00000000-0000-4000-8000-000000000000" },
};
const TABLES = ["responses", "sends", "reactions", "votes", "duplicate_keys", "drop_counts", "muted_senders"];

/** A binding wrapped so every method call is counted. */
function counting<T extends object>(target: T, counter: { n: number }): T {
  return new Proxy(target, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        counter.n++;
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  });
}

async function rows(): Promise<number[]> {
  return Promise.all(TABLES.map((t) => count(t)));
}

describe("the closed refusal", () => {
  it("is a fixed answer that says Responses aren't open yet, and names no reason, limit or sender", () => {
    expect(CLOSED).toEqual({ kind: "err", code: "unavailable", message: "Responses aren't open on this blog yet." });
  });

  it("covers exactly the five fugue:respond Tools", () => {
    expect([...RESPOND_TOOLS].sort()).toEqual(Object.keys(ARGS).sort());
  });
});

describe("security: given Responses closed, when any readers' Tool is called", () => {
  it.each(Object.keys(ARGS))("then %s answers the closed refusal, and nothing is stored, queued, counted or even read", async (tool) => {
    await publishAnswerable();
    const before = await rows();
    const queue = new FakeQueue();
    const db = { n: 0 };
    const posts = { n: 0 };
    const m = readerFugue(queue, { FUGUE_RESPONSES: "closed", DB: counting(DB, db), POSTS: counting(POSTS, posts) });
    expect(await asReader(m, tool, ARGS[tool])).toEqual(CLOSED);
    expect(queue.sent).toEqual([]);
    expect(db.n).toBe(0);
    expect(posts.n).toBe(0);
    expect(await rows()).toEqual(before);
  });

  it.each(Object.keys(ARGS))("then %s with malformed arguments still answers only the closed refusal, so nothing can be probed", async (tool) => {
    const queue = new FakeQueue();
    const m = readerFugue(queue, { FUGUE_RESPONSES: "closed" });
    expect(await asReader(m, tool, "not json")).toEqual(CLOSED);
    expect(await asReader(m, tool, { unknown_member: true })).toEqual(CLOSED);
    expect(queue.sent).toEqual([]);
    expect(await rows()).toEqual(TABLES.map(() => 0));
  });

  it("then the reserved chat Subject gets the same closed refusal: no sender is parsed first", async () => {
    const m = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "closed" });
    expect(await asReader(m, "fugue.respond", response(), { subject: CHAT_SUBJECT })).toEqual(CLOSED);
  });

  it("then the log line has reason closed and no Subject, Grant, argument or text", async () => {
    const m = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "closed" });
    const { line, raw } = await asReaderLogged(m, "fugue.respond", response({ text: "A distinctive kohlrabi thought." }));
    expect(line["reason"]).toBe("closed");
    expect(line["outcome"]).toBe("refused");
    expect(line["subject"] ?? null).toBeNull();
    expect(line["grant_id"] ?? null).toBeNull();
    expect(raw).not.toContain("kohlrabi");
    expect(raw).not.toContain("first-post");
  });

  it("then claims without fugue:respond still get the plain refusal, not the closed one (authorization comes first)", async () => {
    const m = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "closed" });
    const r = await asReader(m, "fugue.respond", response(), { scopes: ["fugue:read"] });
    expect(r).toEqual({ kind: "err", code: "internal", message: "refused" });
  });

  it("then claims that don't verify still get the plain refusal", async () => {
    const m = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "closed" });
    // Signed by a key the Worker doesn't trust for claims.
    const args = JSON.stringify(response());
    const forged = await sign(fugueClaims({ scopes: ["fugue:read", "fugue:respond"] }), received("fugue.respond", args), INDEX_KEY);
    const r = JSON.parse(await m.call(forged, "fugue.respond", args)) as unknown;
    expect(r).toEqual({ kind: "err", code: "internal", message: "refused" });
  });
});

describe("security: FUGUE_RESPONSES is open only when it says exactly open", () => {
  it.each([[undefined], [""], ["Open"], ["OPEN"], [" open"], ["open "], ["yes"], ["true"], ["1"], ["closed"]])("given %j, then fugue.respond is closed", async (value) => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const m = readerFugue(queue, { FUGUE_RESPONSES: value });
    expect(await asReader(m, "fugue.respond", response())).toEqual(CLOSED);
    expect(queue.sent).toEqual([]);
    expect(await count("responses")).toBe(0);
  });

  it("given open, then fugue.respond stores and queues as before", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const r = await asReader(readerFugue(queue, { FUGUE_RESPONSES: "open" }), "fugue.respond", response());
    expect(r.kind).toBe("ok");
    expect(queue.sent).toHaveLength(1);
    expect(await count("responses")).toBe(1);
  });
});

/** A ToolResult with each latest page's cursor replaced by a marker that says one was there. */
function withoutCursor(r: { kind: string }): unknown {
  return JSON.parse(JSON.stringify(r), (key, value: unknown) => {
    if (key !== "text" || typeof value !== "string" || !value.includes('"cursor"')) return value;
    const answer = JSON.parse(value) as { body?: { cursor?: unknown } };
    if (answer.body !== undefined && typeof answer.body.cursor === "string" && answer.body.cursor.length > 0) answer.body.cursor = "<a cursor>";
    return JSON.stringify(answer);
  });
}

describe("given Responses closed, reading and the Owner's Tools", () => {
  it("answer the same as with Responses open", async () => {
    await publishAnswerable();
    const open = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "open" });
    const closed = readerFugue(new FakeQueue(), { FUGUE_RESPONSES: "closed" });
    for (const tool of READ_TOOLS) {
      const args = tool === "fugue.read" ? { slug: "first-post" } : tool === "fugue.search" ? { words: "plain" } : {};
      const a = await call(open, tool, args);
      const b = await call(closed, tool, args);
      expect(b.kind, tool).toBe("ok");
      // fugue.latest's cursor carries the second it was made, so two calls can straddle a second under load: compare with each cursor replaced by a marker. Equality then also shows that b carried a cursor wherever a did.
      expect(withoutCursor(b), tool).toEqual(withoutCursor(a));
    }
    const owner = fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] });
    const past = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
    const draft = JSON.stringify({ post: JSON.parse(postText("second-post", 1, "Some plain words.", [], past)) as unknown });
    const drafted = await callAs(closed, owner, "fugue.draft_post", draft);
    expect(body<{ stored: boolean }>(drafted).stored).toBe(true);
    expect(base.FUGUE_RESPONSES).toBe("open");
  });
});
