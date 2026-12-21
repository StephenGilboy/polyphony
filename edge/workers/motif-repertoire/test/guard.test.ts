// REP-0005 PR 2a, written before anything relies on it (plan, "Aborting
// guards"): under local D1 a write_guard CHECK failure in the middle of a
// batch rolls back the statements before it, and the store tells that
// failure apart from any other. Then the curation log refuses to be
// rewritten.
import { beforeEach, describe, expect, it } from "vitest";
import { GUARD_END, isGuardFailure } from "../src/shell/storage.ts";
import { DB, logMark, proposalRows, reset, store } from "./fixtures/world.ts";

beforeEach(reset);

function insertProposal(reference: string) {
  return DB.prepare("INSERT INTO proposals (reference, stored, security_change, duplicates, state, decline_reason, day) VALUES (?, '{}', 0, '[]', 'open', NULL, '2026-12-21')").bind(reference);
}

function guard(ok: boolean) {
  return DB.prepare("INSERT INTO write_guard (ok) SELECT ?").bind(ok ? 1 : 0);
}

async function guardRows(): Promise<number> {
  return (await DB.prepare("SELECT COUNT(*) AS n FROM write_guard").first<{ n: number }>())?.n ?? 0;
}

describe("the aborting guard under local D1", () => {
  it("given a guard that fails after an earlier insert, then the whole batch rolls back: the earlier insert isn't there", async () => {
    await expect(DB.batch([insertProposal("P-000000000a"), guard(false), insertProposal("P-000000000b"), DB.prepare(GUARD_END)])).rejects.toThrow();
    expect(await proposalRows()).toEqual([]);
    expect(await guardRows()).toBe(0);
  });

  it("given a guard that passes, then every statement is applied and the guard table is empty again", async () => {
    await DB.batch([guard(true), insertProposal("P-000000000a"), insertProposal("P-000000000b"), DB.prepare(GUARD_END)]);
    expect((await proposalRows()).map((r) => r.reference)).toEqual(["P-000000000a", "P-000000000b"]);
    expect(await guardRows()).toBe(0);
  });

  it("a guard condition over the table's own rows is read inside the batch, after the statements before it", async () => {
    // The second guard sees the row the batch itself inserted, so it fails.
    const condition = DB.prepare("INSERT INTO write_guard (ok) SELECT count(*) = 0 FROM proposals WHERE reference = ?").bind("P-000000000a");
    await expect(DB.batch([insertProposal("P-000000000a"), condition, DB.prepare(GUARD_END)])).rejects.toThrow();
    expect(await proposalRows()).toEqual([]);
  });

  it("the store answers changed for the guard's own failure and rethrows any other", async () => {
    expect(await store.guarded([guard(false), insertProposal("P-000000000a")])).toBe("changed");
    expect(await store.guarded([guard(true), insertProposal("P-000000000a")])).toBe("done");
    expect(await guardRows()).toBe(0);
    // A primary-key clash is not the guard: it is rethrown, so it can never read as "someone changed it".
    await expect(store.guarded([guard(true), insertProposal("P-000000000a")])).rejects.toThrow();
    let other: unknown;
    try {
      await DB.batch([insertProposal("P-000000000a")]);
    } catch (e) {
      other = e;
    }
    expect(isGuardFailure(other)).toBe(false);
    expect((await proposalRows()).map((r) => r.reference)).toEqual(["P-000000000a"]);
  });
});

describe("security: Repertoire's Audit log is append-only", () => {
  it("refuses UPDATE, DELETE and a replace onto an existing row", async () => {
    await DB.prepare("INSERT INTO curation_log (request, subject, grant_id, action, target, detail) VALUES ('r', 's', 'g', 'import', 'P-000000000a', NULL)").run();
    const id = await logMark();
    await expect(DB.prepare("UPDATE curation_log SET target = 'x' WHERE id = ?").bind(id).run()).rejects.toThrow(/append-only/);
    await expect(DB.prepare("DELETE FROM curation_log WHERE id = ?").bind(id).run()).rejects.toThrow(/append-only/);
    await expect(DB.prepare("INSERT OR REPLACE INTO curation_log (id, request, subject, grant_id, action, target) VALUES (?, 'r', 's', 'g', 'import', 'y')").bind(id).run()).rejects.toThrow(/append-only/);
    expect(await DB.prepare("SELECT target FROM curation_log WHERE id = ?").bind(id).first<{ target: string }>()).toEqual({ target: "P-000000000a" });
  });

  it("refuses an action word outside the closed list", async () => {
    await expect(DB.prepare("INSERT INTO curation_log (request, subject, grant_id, action, target) VALUES ('r', 's', 'g', 'publish', 'x')").run()).rejects.toThrow();
  });
});
