// FUG-0005 PR 4: fugue.my_responses and fugue.withdraw. A sender sees only
// their own Responses, each received or seen, listed only inside the core's
// listing window whatever its Disposition (D-377); withdraw unfeatures and
// deletes one of them, and answers the same fixed text whatever the
// reference named. The sender is the claims' Subject, never an argument.
import { withdrawn as coreWithdrawn, loadConfig } from "@polyphony/fugue";
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG, LOADED_CONFIG_TEXT } from "./fixtures/config.ts";
import { CHAT_SUBJECT, FakeQueue, SENDER_KEY, asReader, asReaderLogged, publishAnswerable, readerFugue, response } from "./fixtures/respond.ts";
import { DB, MANIFEST, body, count, now, reset } from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

const DAY = 86_400;
const OTHER_KEY = `v1:verified:${"B".repeat(42)}A`;
const WINDOW_DAYS = Math.min(CONFIG.retention.held_days, CONFIG.retention.collected_days);

type Listed = { reference: string; post: string; sent: number; state: "received" | "seen" };
type Framed<T> = { body: T; licence: unknown; about: unknown; source: unknown };

function m() {
  return readerFugue(new FakeQueue());
}

function listed(r: Parameters<typeof body>[0]): Listed[] {
  return body<Framed<{ responses: Listed[] }>>(r).body.responses;
}

type Seed = { id: string; sender?: string; arrived: number; disposition?: string; handled?: number | null; featured?: 0 | 1; row?: string; key?: string | null };

/** Stores a Response row as the shell does, or the text-free row a Dropped one keeps (D-377). */
async function seed(s: Seed): Promise<void> {
  await DB.prepare(
    "INSERT INTO responses (id, post, sender_key, ip_key, row, disposition, featured, arrived, handled, queued_at, duplicate_key) VALUES (?1, 'first-post', ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?6, ?8)",
  )
    .bind(s.id, s.sender ?? SENDER_KEY, s.row ?? "{}", s.disposition ?? "collected", s.featured ?? 0, s.arrived, s.handled ?? null, s.key ?? null)
    .run();
}

async function feature(id: string): Promise<void> {
  await DB.prepare("INSERT INTO feed_log (feed_time, kind, item_id) VALUES (?1, 'featured', ?2)").bind(now(), id).run();
}

async function withdrawnText(): Promise<string> {
  const c = loadConfig(LOADED_CONFIG_TEXT);
  if (!c.ok) throw new Error("config");
  const a = coreWithdrawn(c.value);
  if (!a.ok) throw new Error("withdrawn");
  return JSON.stringify(a.value);
}

describe("fugue.my_responses and fugue.withdraw in the manifest", () => {
  it("each requires fugue:respond, with a closed schema and no Subject or sender; my_responses is read-only, withdraw destructive and idempotent", () => {
    const list = MANIFEST.tools.find((x) => x.name === "fugue.my_responses");
    const withdraw = MANIFEST.tools.find((x) => x.name === "fugue.withdraw");
    expect(list?.required_scope).toBe("fugue:respond");
    expect(withdraw?.required_scope).toBe("fugue:respond");
    expect(list?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(withdraw?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    for (const t of [list, withdraw]) {
      expect((t?.input_schema as { additionalProperties?: boolean } | undefined)?.additionalProperties).toBe(false);
      const props = Object.keys((t?.input_schema as { properties?: object } | undefined)?.properties ?? {});
      expect(props.some((p) => /subject|sender/.test(p))).toBe(false);
    }
  });
});

describe("storage: the sender's Responses are selected by an index (0004)", () => {
  it("has responses_sender on (sender_key, arrived)", async () => {
    const row = await DB.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'responses_sender'").first<{ sql: string }>();
    expect(row?.sql).toMatch(/responses \(sender_key, arrived\)/);
  });
});

describe("acceptance: given a sender, when fugue.my_responses is called", () => {
  it("then with nothing sent it answers exactly an empty list, ok and in the public frame", async () => {
    const r = await asReader(m(), "fugue.my_responses", {});
    const b = body<Framed<unknown>>(r);
    expect(b.body).toEqual({ responses: [] });
    expect({ licence: b.licence, about: b.about, source: b.source }).toEqual({ licence: CONFIG.frame.licence, about: CONFIG.frame.about, source: CONFIG.frame.source });
  });

  it("then only that Subject's Responses come back, newest first, each with Post, sent time and received or seen", async () => {
    const t = now();
    await seed({ id: "mine-old", arrived: t - 100 });
    await seed({ id: "mine-seen", arrived: t - 10, handled: t - 5 });
    await seed({ id: "theirs", sender: OTHER_KEY, arrived: t - 1 });
    expect(listed(await asReader(m(), "fugue.my_responses", {}))).toEqual([
      { reference: "mine-seen", post: "first-post", sent: t - 10, state: "seen" },
      { reference: "mine-old", post: "first-post", sent: t - 100, state: "received" },
    ]);
  });

  it("then a Response sent through fugue.respond is listed as received under the reference it was stored with", async () => {
    await publishAnswerable();
    const f = m();
    expect((await asReader(f, "fugue.respond", response())).kind).toBe("ok");
    const stored = await DB.prepare("SELECT id FROM responses").first<{ id: string }>();
    const list = listed(await asReader(f, "fugue.my_responses", {}));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reference: stored?.id, post: "first-post", state: "received" });
  });
});

describe("security: the listing window decides what is listed, never the Disposition (D-377)", () => {
  it("given Dropped, Held and Collected Responses of the same age inside the window, then each is listed as received and they look the same", async () => {
    const at = now() - (WINDOW_DAYS - 1) * DAY;
    // The Dropped one is the text-free row the drop keeps: no text, no display name.
    await seed({ id: "d", arrived: at, disposition: "dropped", row: "{}" });
    await seed({ id: "h", arrived: at, disposition: "held", row: JSON.stringify({ text: "held words" }) });
    await seed({ id: "c", arrived: at, disposition: "collected", row: JSON.stringify({ text: "kept words" }) });
    const r = await asReader(m(), "fugue.my_responses", {});
    const list = listed(r);
    expect(list.map((x) => x.reference)).toEqual(["c", "d", "h"]);
    expect(new Set(list.map((x) => JSON.stringify({ ...x, reference: "" })))).toHaveProperty("size", 1);
    const text = r.kind === "ok" ? (r.content[0]?.text ?? "") : "";
    expect(text).not.toMatch(/dropped|held|collected|words|disposition/i);
  });

  it("given Responses older than the window, whatever their Disposition, then none is listed", async () => {
    const old = now() - (WINDOW_DAYS + 2) * DAY;
    for (const d of ["dropped", "held", "collected"]) await seed({ id: `old-${d}`, arrived: old, disposition: d });
    expect(listed(await asReader(m(), "fugue.my_responses", {}))).toEqual([]);
  });

  it("given the shared chat Subject, then my_responses and withdraw are refused with refused_chat and nothing changes", async () => {
    await seed({ id: "x", arrived: now() });
    for (const [tool, args] of [
      ["fugue.my_responses", {}],
      ["fugue.withdraw", { reference: "x" }],
    ] as const) {
      const r = await asReaderLogged(m(), tool, args, { subject: CHAT_SUBJECT });
      expect(r.result).toEqual(REFUSED);
      expect(r.line).toMatchObject({ outcome: "refused", reason: "refused_chat" });
    }
    expect(await count("responses")).toBe(1);
  });

  it("given a member besides the closed schema's, then invalid_arguments", async () => {
    const r = await asReader(m(), "fugue.my_responses", { sender: OTHER_KEY });
    expect(r).toMatchObject({ kind: "err", code: "invalid_arguments" });
    const w = await asReader(m(), "fugue.withdraw", { reference: "x", sender: OTHER_KEY });
    expect(w).toMatchObject({ kind: "err", code: "invalid_arguments" });
  });
});

describe("acceptance: given one of the sender's own Responses, when fugue.withdraw is called", () => {
  it("then it is unfeatured (its Feed entry gone) and deleted with its own duplicate key, and the answer is the core's fixed text", async () => {
    const t = now();
    await seed({ id: "r1", arrived: t - 50, featured: 1, key: "k1" });
    await DB.prepare("INSERT INTO duplicate_keys (key, stored_at) VALUES ('k1', ?1)").bind(t - 50).run();
    await feature("r1");
    const r = await asReader(m(), "fugue.withdraw", { reference: "r1" });
    expect(r.kind === "ok" && r.content[0]?.text).toBe(await withdrawnText());
    expect(await count("responses")).toBe(0);
    expect(await count("feed_log", "kind = 'featured'")).toBe(0);
    expect(await count("duplicate_keys")).toBe(0);
    expect(listed(await asReader(m(), "fugue.my_responses", {}))).toEqual([]);
  });

  it("then a reused duplicate key stored for a later Response is kept", async () => {
    const t = now();
    // An expired key was reused: r-new stored the same key later.
    await seed({ id: "r-old", arrived: t - 3 * DAY, key: "k" });
    await seed({ id: "r-new", arrived: t - 10, key: "k" });
    await DB.prepare("INSERT INTO duplicate_keys (key, stored_at) VALUES ('k', ?1)").bind(t - 10).run();
    await asReader(m(), "fugue.withdraw", { reference: "r-old" });
    expect(await count("duplicate_keys", "key = 'k'")).toBe(1);
    expect(await count("responses", "id = 'r-new'")).toBe(1);
  });

  it("then a withdrawn Response still counts toward every limit: the Send log is untouched", async () => {
    await publishAnswerable();
    const f = m();
    await asReader(f, "fugue.respond", response());
    const id = (await DB.prepare("SELECT id FROM responses").first<{ id: string }>())?.id ?? "";
    const sends = await count("sends");
    await asReader(f, "fugue.withdraw", { reference: id });
    expect(await count("responses")).toBe(0);
    expect(await count("sends")).toBe(sends);
  });
});

describe("security: given another Subject's or an unknown reference, when fugue.withdraw is called", () => {
  it("then nothing changes and the answer is the same as for the sender's own Response", async () => {
    const t = now();
    await seed({ id: "theirs", sender: OTHER_KEY, arrived: t - 5, featured: 1, key: "kt" });
    await DB.prepare("INSERT INTO duplicate_keys (key, stored_at) VALUES ('kt', ?1)").bind(t - 5).run();
    await feature("theirs");
    await seed({ id: "mine", arrived: t - 5 });
    const foreign = await asReader(m(), "fugue.withdraw", { reference: "theirs" });
    const unknown = await asReader(m(), "fugue.withdraw", { reference: "nothing-here" });
    const own = await asReader(m(), "fugue.withdraw", { reference: "mine" });
    expect(foreign).toEqual(own);
    expect(unknown).toEqual(own);
    expect(await count("responses", "id = 'theirs'")).toBe(1);
    expect(await count("feed_log", "kind = 'featured'")).toBe(1);
    expect(await count("duplicate_keys", "key = 'kt'")).toBe(1);
  });
});
