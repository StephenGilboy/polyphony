// FUG-0005 PR 1: fugue.respond, stored unconfirmed and pending, queued with
// its reference only, answered with the fixed acknowledgement. Through
// FugueMotifs over the pool's local D1 and R2 with a fake moderation Queue
// (test/fixtures/respond.ts). Limits come in PR 2.
import { acknowledgement, loadConfig } from "@polyphony/fugue";
import { beforeEach, describe, expect, it } from "vitest";
import { LOADED_CONFIG_TEXT } from "./fixtures/config.ts";
import {
  CHAT_SUBJECT,
  FakeQueue,
  SENDER_KEY,
  asReader,
  asReaderLogged,
  publishAnswerable,
  readerFugue,
  response,
  responses,
} from "./fixtures/respond.ts";
import { DB, MANIFEST, call, count, reset } from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const INTERNAL = { kind: "err", code: "internal", message: "internal" };

function ackResult() {
  const config = loadConfig(LOADED_CONFIG_TEXT);
  if (!config.ok) throw new Error("test config refused");
  const ack = acknowledgement(config.value);
  if (!ack.ok) throw new Error("no acknowledgement");
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(ack.value) }] };
}

/** Nothing about any Response is stored. */
async function nothingStored(): Promise<void> {
  expect(await count("responses")).toBe(0);
  expect(await count("duplicate_keys")).toBe(0);
}

/** A D1 binding whose batch always fails, every other call passed through. */
function failingBatch() {
  return new Proxy(DB, {
    get(t, p) {
      if (p === "batch") return async () => Promise.reject(new Error("D1 unavailable"));
      const v = Reflect.get(t, p, t) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

describe("fugue.respond in the manifest", () => {
  it("requires fugue:respond, sends (not idempotent) and has a closed schema with no Subject, sender or reference", () => {
    const tool = MANIFEST.tools.find((t) => t.name === "fugue.respond");
    expect(tool?.required_scope).toBe("fugue:respond");
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: false });
    const schema = tool?.input_schema as { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(["display_name", "feature_consent", "kind", "post", "prompt", "text"]);
    expect(schema.required.sort()).toEqual(["feature_consent", "kind", "post", "text"]);
    for (const name of Object.keys(schema.properties)) expect(name).not.toMatch(/subject|sender|reference|session|ip/);
  });
});

describe("given a published Post, when a reader responds", () => {
  it("then the Response is stored unconfirmed and pending, under the claims' sender key, and the answer is the fixed acknowledgement", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    expect(await asReader(readerFugue(queue), "fugue.respond", response({ prompt: "what_next", display_name: "Sam" }))).toEqual(ackResult());
    const [row, ...rest] = await responses();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ post: "first-post", sender_key: SENDER_KEY, ip_key: null, disposition: "pending", featured: 0, handled: null });
    expect(JSON.parse(row?.row ?? "")).toEqual({
      post: "first-post",
      prompt: "what_next",
      kind: "thought",
      text: "A useful thought about this.",
      display_name: "Sam",
      consent: { consent: "yes", confirmation: "unconfirmed" },
    });
    expect(row?.duplicate_key).not.toBeNull();
    expect(await count("duplicate_keys", `key = '${row?.duplicate_key ?? ""}'`)).toBe(1);
  });

  it("then one moderation job holding only the Response's reference goes on the Queue, and when it was queued is recorded", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    await asReader(readerFugue(queue), "fugue.respond", response());
    const [row] = await responses();
    expect(queue.sent).toEqual([{ reference: row?.id }]);
    expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(row?.queued_at).not.toBeNull();
  });

  it("then the acknowledgement holds no reference: the same answer for every Response", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const a = await asReader(m, "fugue.respond", response({ text: "First thought here." }));
    const b = await asReader(m, "fugue.respond", response({ text: "Second thought here." }));
    expect(a).toEqual(b);
    const ids = (await responses()).map((r) => r.id);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(JSON.stringify(a)).not.toContain(id);
  });

  it("then no featuring consent is recorded as no (a yes is recorded unconfirmed, above)", async () => {
    await publishAnswerable();
    const m = readerFugue(new FakeQueue());
    await asReader(m, "fugue.respond", response({ feature_consent: false }));
    expect(JSON.parse((await responses())[0]?.row ?? "").consent).toEqual({ consent: "no" });
  });

  it("then a text with \\r\\n line ends is accepted and stored with \\n (FU-222)", async () => {
    await publishAnswerable();
    expect(await asReader(readerFugue(new FakeQueue()), "fugue.respond", response({ text: "Line one.\r\nLine two." }))).toEqual(ackResult());
    const stored = JSON.parse((await responses())[0]?.row ?? "") as { text: string };
    expect(stored.text).toBe("Line one.\nLine two.");
  });

  it("then the same Response again gets the same acknowledgement, and nothing new is stored or queued", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const first = await asReader(m, "fugue.respond", response());
    expect(await asReader(m, "fugue.respond", response())).toEqual(first);
    expect(await count("responses")).toBe(1);
    expect(queue.sent).toHaveLength(1);
  });

  it("then a pending Response changes nothing fugue.read answers", async () => {
    await publishAnswerable();
    const m = readerFugue(new FakeQueue());
    const before = await call(m, "fugue.read", { slug: "first-post" });
    await asReader(m, "fugue.respond", response());
    expect(await call(m, "fugue.read", { slug: "first-post" })).toEqual(before);
  });

  it("then a muted sender's call runs the same code and gets the same answer (muting acts at moderation, FUG-0006)", async () => {
    await publishAnswerable();
    await DB.prepare("INSERT INTO muted_senders (sender_key, muted_at) VALUES (?1, 1)").bind(SENDER_KEY).run();
    const queue = new FakeQueue();
    expect(await asReader(readerFugue(queue), "fugue.respond", response())).toEqual(ackResult());
    expect(await count("responses")).toBe(1);
    expect(queue.sent).toHaveLength(1);
  });
});

describe("given a Response fugue.respond can't take", () => {
  it("for a Post that isn't published, then the core's not-found answer and nothing stored or queued", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    const notFound = await call(m, "fugue.read", { slug: "no-such-post" });
    expect(await asReader(m, "fugue.respond", response({ post: "no-such-post" }))).toEqual(notFound);
    await nothingStored();
    expect(queue.sent).toEqual([]);
  });

  it("that the core refuses, then invalid_arguments with each problem's path and hint, no part of the text, and nothing stored", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const long = `${"Overlong words ".repeat(60)}end.`;
    const r = await asReader(readerFugue(queue), "fugue.respond", response({ text: long, prompt: "no_such_prompt" }));
    expect(r.kind).toBe("err");
    if (r.kind !== "err") return;
    expect(r.code).toBe("invalid_arguments");
    expect(r.message).toMatch(/^The Response was not accepted\. Nothing was stored\.\n/);
    expect(r.message).toContain("$.text");
    expect(r.message).toContain("$.prompt");
    expect(r.message).not.toContain("Overlong");
    expect(r.message).not.toContain("no_such_prompt");
    await nothingStored();
    expect(queue.sent).toEqual([]);
  });

  it("when the Queue send fails, then internal, and neither the Response nor its duplicate key stays stored", async () => {
    await publishAnswerable();
    const { result, line } = await asReaderLogged(readerFugue(new FakeQueue(true)), "fugue.respond", response());
    expect(result).toEqual(INTERNAL);
    expect(line).toMatchObject({ outcome: "internal", reason: "queue-failed" });
    await nothingStored();
  });

  it("when D1 fails to store it, then internal and nothing is queued", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    expect(await asReader(readerFugue(queue, { DB: failingBatch() }), "fugue.respond", response())).toEqual(INTERNAL);
    expect(queue.sent).toEqual([]);
    await nothingStored();
  });
});

describe("security: fugue.respond", () => {
  it("given claims without fugue:respond, then the fixed refusal, and nothing is stored or queued", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    expect(await asReader(readerFugue(queue), "fugue.respond", response(), { scopes: ["fugue:read"] })).toEqual(REFUSED);
    await nothingStored();
    expect(queue.sent).toEqual([]);
  });

  it("given a caller naming a Subject, sender or reference in the arguments, then the closed schema refuses it and nothing is stored", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const m = readerFugue(queue);
    for (const extra of [{ subject: `${"S".repeat(42)}A` }, { sender_key: "v1:verified:x" }, { reference: "r" }, { session: "s" }]) {
      expect(await asReader(m, "fugue.respond", response(extra))).toEqual(INVALID);
    }
    for (const bad of [response({ feature_consent: "yes" }), response({ text: 7 }), { post: "first-post" }, "[]"]) {
      expect(await asReader(m, "fugue.respond", bad)).toEqual(INVALID);
    }
    await nothingStored();
    expect(queue.sent).toEqual([]);
  });

  it("given claims with the reserved chat Subject, then the fixed refusal, nothing read, stored or queued, and refused_chat in the log", async () => {
    await publishAnswerable();
    const queue = new FakeQueue();
    const reads = { n: 0 };
    const counted = new Proxy(DB, {
      get(t, p) {
        const v = Reflect.get(t, p, t) as unknown;
        if (typeof v !== "function") return v;
        return (...a: unknown[]) => {
          reads.n++;
          return (v as (...a: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    const { result, line } = await asReaderLogged(readerFugue(queue, { DB: counted }), "fugue.respond", response(), { subject: CHAT_SUBJECT });
    expect(result).toEqual(REFUSED);
    expect(line).toMatchObject({ outcome: "refused", reason: "refused_chat" });
    expect(reads.n).toBe(0);
    expect(queue.sent).toEqual([]);
    await nothingStored();
  });

  it("logs one line per call and never the text, display name, slug or reference, whatever the outcome", async () => {
    await publishAnswerable();
    const TEXT = "A rutabaga-flavoured thought here.";
    const NAME = "Quillon Example";
    const queue = new FakeQueue();
    const raws: string[] = [];
    const args = response({ text: TEXT, display_name: NAME, prompt: "what_next" });
    raws.push((await asReaderLogged(readerFugue(queue), "fugue.respond", args)).raw);
    raws.push((await asReaderLogged(readerFugue(queue), "fugue.respond", args)).raw);
    raws.push((await asReaderLogged(readerFugue(new FakeQueue(true)), "fugue.respond", response({ text: `${TEXT} Again.`, display_name: NAME }))).raw);
    raws.push((await asReaderLogged(readerFugue(queue), "fugue.respond", response({ text: `${TEXT} ${"x".repeat(700)}`, display_name: NAME }))).raw);
    raws.push((await asReaderLogged(readerFugue(queue, { DB: failingBatch() }), "fugue.respond", response({ text: `${TEXT} Third.`, display_name: NAME }))).raw);
    const unlisted = await asReaderLogged(readerFugue(queue), "fugue.respond", response({ post: "first-post-gone", text: `${TEXT} Fourth.`, display_name: NAME }));
    expect(unlisted.line).toMatchObject({ outcome: "ok", reason: "not-listed" });
    raws.push(unlisted.raw);
    const chat = await asReaderLogged(readerFugue(queue), "fugue.respond", args, { subject: CHAT_SUBJECT });
    expect(chat.line).toMatchObject({ outcome: "refused", reason: "refused_chat" });
    raws.push(chat.raw);
    const ids = (await responses()).map((r) => r.id);
    for (const raw of raws) {
      for (const banned of ["rutabaga", "Quillon", "first-post", "what_next", ...ids]) expect(raw).not.toContain(banned);
    }
  });
});
