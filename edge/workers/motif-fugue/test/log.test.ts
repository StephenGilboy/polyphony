// FUG-0003: Fugue's log line (A9) and its configuration (A-new, config),
// through FugueMotifs made with chosen envs, console.log captured.
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { CURSOR_KEYS, DUPLICATE_KEY_SECRET, INDEX_KEY, SECRETS } from "./fixtures/config.ts";
import { DB, READ_TOOLS, callLogged, floor, fugueWith, motif, now, postText, publish, reset, seedNote } from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

const FIELDS = ["request_id", "worker", "environment", "subject", "grant_id", "motif", "tool", "outcome", "reason", "kid", "duration_ms", "counts"];
const WORDS = "zucchini-secretish";
const ARGS: Record<string, unknown> = { "fugue.latest": {}, "fugue.search": { words: WORDS }, "fugue.read": { slug: "first-post" } };

describe("the Worker logs one JSON line per call", () => {
  it("with the listed fields and counts, and never the words, cursor, slug, Post text, claims or any key or secret", async () => {
    const text = postText("first-post", 1, `Some ${WORDS} text.`);
    await publish(1, [{ text, slug: "first-post", revision: 1 }]);
    await seedNote("n1", `A ${WORDS} note.`, now() - 10);
    const raws: string[] = [];
    let cursor = "";
    for (const tool of READ_TOOLS) {
      const { line, raw, result, signed } = await callLogged(motif, tool, ARGS[tool]);
      expect(Object.keys(line).sort()).toEqual([...FIELDS].sort());
      expect(line).toMatchObject({ motif: "fugue", tool, outcome: "ok" });
      expect(Object.keys(line["counts"] as object).sort()).toEqual(["appended", "hits", "items", "synced"]);
      expect(raw).not.toContain(signed);
      if (tool === "fugue.latest" && result.kind === "ok") cursor = (JSON.parse(result.content[0]?.text ?? "{}") as { body: { cursor: string } }).body.cursor;
      raws.push(raw);
    }
    const again = await callLogged(motif, "fugue.latest", { cursor });
    raws.push(again.raw);
    for (const raw of raws) {
      for (const banned of [WORDS, "first-post", "Some ", cursor, TEST_KEY.jwk.x, INDEX_KEY.jwk.x, TEST_ISSUER, ...SECRETS]) {
        if (banned !== "") expect(raw).not.toContain(banned);
      }
    }
  });

  it("counts what the call did: items, hits, appended and synced", async () => {
    await publish(1, [{ text: postText("first-post", 1, "Rhubarb."), slug: "first-post", revision: 1 }]);
    const latest = await callLogged(motif, "fugue.latest");
    expect(latest.line["counts"]).toMatchObject({ items: 1, appended: 1 });
    const search = await callLogged(motif, "fugue.search", { words: "rhubarb" });
    expect((search.line["counts"] as { synced: number }).synced).toBeGreaterThan(0);
    expect(search.line["counts"]).toMatchObject({ items: 1, hits: 1 });
  });

  it("names the Tool only when it is one of Fugue's: any other is unknown, never its text", async () => {
    const unknown = await callLogged(motif, "fugue.secret_tool_name");
    expect(unknown.line).toMatchObject({ tool: "unknown", outcome: "not_found" });
    expect(unknown.raw).not.toContain("secret_tool_name");
  });
});

describe("given the floor update after a fresh accept failing", () => {
  it("then each Tool still serves the index (it is at least the floor), and the log's reason is floor-update-failed", async () => {
    await publish(1, [{ text: postText("first-post", 1, "Rhubarb."), slug: "first-post", revision: 1 }]);
    const failing = new Proxy(DB, {
      get(t, p) {
        const v = Reflect.get(t, p, t) as unknown;
        if (p !== "prepare" || typeof v !== "function") return typeof v === "function" ? (v as () => unknown).bind(t) : v;
        return (sql: string) => {
          if (sql.startsWith("UPDATE index_state")) throw new Error("D1 is down");
          return (v as (s: string) => unknown).call(t, sql);
        };
      },
    });
    const args: Record<string, unknown> = { "fugue.latest": {}, "fugue.search": { words: "rhubarb" }, "fugue.read": { slug: "first-post" } };
    for (const tool of READ_TOOLS) {
      // A new FugueMotif each time: its own cache, so every call is a fresh accept.
      const { result, line } = await callLogged(fugueWith({ DB: failing }), tool, args[tool]);
      expect(result.kind).toBe("ok");
      expect(line).toMatchObject({ tool, outcome: "ok", reason: "floor-update-failed" });
    }
    expect(await floor()).toBe(0);
  });
});

describe("security: given Fugue's configuration missing or refused", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["no FUGUE_CONFIG", { FUGUE_CONFIG: undefined }, "config:missing-fugue-config"],
    ["a config check_config refuses", { FUGUE_CONFIG: "{}" }, "config:fugue-config:Refused"],
    ["no index verifying keys", { FUGUE_INDEX_VERIFYING_KEYS: undefined }, "config:index-keys:missing-keys"],
    ["no duplicate-key secret", { FUGUE_DUPLICATE_KEY_SECRET: undefined }, "config:missing-duplicate-key-secret"],
    ["no cursor keys", { FUGUE_CURSOR_KEYS: undefined }, "config:missing-cursor-keys"],
    ["cursor keys that aren't the shape", { FUGUE_CURSOR_KEYS: "[]" }, "config:malformed-cursor-keys"],
    [
      "one secret reused for both",
      { FUGUE_CURSOR_KEYS: JSON.stringify({ current: { kid: "k1", secret: DUPLICATE_KEY_SECRET }, accepted: [] }) },
      "config:fugue-keys:SameKeyBytes",
    ],
    ["no Cadence keys", { CADENCE_VERIFYING_KEYS: undefined }, "config:missing-keys"],
  ])("given %s, then every call is refused and the log names it", async (_name, over, reason) => {
    const m = fugueWith(over);
    for (const tool of READ_TOOLS) {
      const { result, line, raw } = await callLogged(m, tool, ARGS[tool]);
      expect(result).toEqual(REFUSED);
      expect(line["reason"]).toBe(reason);
      for (const s of [...SECRETS, CURSOR_KEYS.current.secret]) expect(raw).not.toContain(s);
    }
  });

  it.each([["prod"], [""], ["Staging"], [" staging"], [undefined]])("given POLYPHONY_ENVIRONMENT %j, then every call is refused, the log saying why", async (environment) => {
    for (const tool of READ_TOOLS) {
      const { result, line } = await callLogged(fugueWith({ POLYPHONY_ENVIRONMENT: environment }), tool, ARGS[tool]);
      expect(result).toEqual(REFUSED);
      expect(line["reason"]).toBe("environment");
      // Every line has the counts, one for a call that reached no Tool too.
      expect(line["counts"]).toEqual({ items: 0, hits: 0, appended: 0, synced: 0 });
    }
  });
});
