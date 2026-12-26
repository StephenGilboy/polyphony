// REP-0003: one JSON log line per call, through the shared logger: the
// template's fields plus counts. Never the id asked for, Lesson text, the
// claims or a key.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_READ, TOOL_THEMES } from "../src/domain/manifest.ts";
import { OWNER, callLogged, lesson, motif, reset } from "./fixtures/world.ts";
import { logsOf } from "./helpers.ts";

beforeEach(reset);

describe("the log line", () => {
  it("is one line per call with the counts, and never the id asked for or Lesson text", async () => {
    const l = await lesson({ n: 1, audience: "public", title: "Loggable title probe" });
    const { lines } = await callLogged(TOOL_READ, { id: l.id }, OWNER);
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(line).toMatchObject({ worker: "motif-repertoire", outcome: "ok", motif: "repertoire", tool: TOOL_READ, reason: null, counts: { items: 1, hits: 1, appended: 0, synced: 0 } });
    expect(lines[0]).not.toContain(l.id);
    expect(lines[0]).not.toContain("Loggable title probe");
  });

  it("says not_found as the reason for a missing or hidden Lesson, and nothing of the id", async () => {
    const { lines } = await callLogged(TOOL_READ, { id: "L-00000000zz" });
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ outcome: "ok", reason: "not_found", counts: { items: 0, hits: 0, appended: 0, synced: 0 } });
    expect(lines[0]).not.toContain("L-00000000zz");
  });

  it("logs themes with no counts", async () => {
    const { lines } = await callLogged(TOOL_THEMES);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ outcome: "ok", tool: TOOL_THEMES, counts: { items: 0, hits: 0, appended: 0, synced: 0 } });
  });

  it("has the counts last, on a refusal before the claims too", async () => {
    const KEYS = ["request_id", "worker", "environment", "outcome", "subject", "grant_id", "motif", "tool", "reason", "kid", "duration_ms", "counts"];
    const answered = await callLogged(TOOL_THEMES);
    const refused = await logsOf(() => motif.call("garbage", TOOL_THEMES, "{}"));
    for (const [line] of [answered.lines, refused]) expect(Object.keys(JSON.parse(line ?? "{}") as object)).toEqual(KEYS);
    expect(JSON.parse(refused[0] ?? "{}")).toMatchObject({ outcome: "refused", counts: { items: 0, hits: 0, appended: 0, synced: 0 } });
  });
});
