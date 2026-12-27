// REP-0004 PR 2 (D-465): migration 0003 over a database that already holds
// Proposals. Those turned down as not_shareable before it lose their text, in
// the core's own bytes; every other row stays as it was. On SQLite in Node,
// since the Workers tests start with every migration applied.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decline, propose } from "@polyphony/repertoire";
import { beforeEach, describe, expect, it } from "vitest";
import { TEST_CONFIG } from "../fixtures/config.ts";

const dir = resolve(import.meta.dirname, "..", "..", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const sql = (prefix: string): string => readFileSync(join(dir, files.find((f) => f.startsWith(prefix)) ?? ""), "utf8");

const DAY = "2026-12-20";
const ROWS = [
  ["not_shareable", "declined"],
  ["not_a_lesson", "declined"],
  ["duplicate", "declined"],
  ["wrong", "declined"],
  ["not_now", "declined"],
  [null, "open"],
  [null, "approved"],
] as const;

/** An import's Stored Proposal, as the core makes it. */
function made(n: number): { reference: string; stored: string } {
  const text = JSON.stringify({
    title: `Marmalade number ${n}`,
    what_happened: "The marmalade was late.",
    what_we_learned: `Marmalade ${n} sets slowly in winter.`,
    applies_when: "when marmalade is made",
    themes: ["ci"],
    basis: "measured",
    evidence: [],
    source_label: "Example project",
    happened: "2026-12",
    supersedes: [],
    review_note: "Worth a look.",
  });
  const r = propose(TEST_CONFIG, text, [], { themes: [], labels: [], sites: [] }, { client_id: "c_9", client_name: null, environment: "staging", made_by: "import", random: n.toString(16).padStart(16, "0"), today: DAY, tool_names: [] });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

type Row = { reference: string; stored: string; duplicates: string; state: string; decline_reason: string | null; day: string };

describe("migration 0003 over Proposals from before", () => {
  let db: DatabaseSync;
  let before: Row[];
  const rows = (): Row[] => db.prepare("SELECT reference, stored, duplicates, state, decline_reason, day FROM proposals ORDER BY rowid").all().map((r) => ({ ...r }) as Row);
  const requests = (): unknown[] => db.prepare("SELECT handle FROM approval_requests ORDER BY handle").all().map((r) => r["handle"]);

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec(sql("0001"));
    db.exec(sql("0002"));
    for (const [n, [reason, state]] of ROWS.entries()) {
      const { reference, stored } = made(n + 1);
      db.prepare("INSERT INTO proposals (reference, stored, security_change, duplicates, state, decline_reason, day) VALUES (?, ?, 0, '[\"L-0000000001\"]', ?, ?, ?)").run(reference, stored, state, reason, DAY);
      db.prepare("INSERT INTO approval_requests (handle, subject, grant_id, tool, refs, expires, used) VALUES (?, 's', 'g', 'repertoire.approve', ?, 0, 1)").run(`h${n}`, JSON.stringify({ items: [{ reference }], form: stored }));
    }
    before = rows();
    db.exec(sql("0003"));
  });

  it("security: given one turned down as not_shareable, then what is left is exactly what the core's decline leaves, and nothing else holds its text", () => {
    const [was] = before;
    const [now] = rows();
    if (was === undefined || now === undefined) throw new Error("no row");
    const declined = decline(was.stored, "not_shareable", "staging");
    if (!declined.ok) throw new Error(JSON.stringify(declined.error));
    expect(now).toEqual({ ...was, stored: declined.value.emptied, duplicates: "[]" });
    expect(requests()).toEqual(["h1", "h2", "h3", "h4", "h5", "h6"]);
    expect(JSON.stringify(db.prepare("SELECT * FROM proposals").all())).not.toContain("Marmalade number 1");
    expect(JSON.stringify(db.prepare("SELECT * FROM approval_requests").all())).not.toContain("Marmalade number 1");
  });

  it("given any other Proposal, open, approved or turned down for another reason, then nothing of it changes, and it is an import", () => {
    expect(rows().slice(1)).toEqual(before.slice(1));
    expect(db.prepare("SELECT DISTINCT made_by, grant_id, title_key, learned_key FROM proposals").all().map((r) => ({ ...r }))).toEqual([{ made_by: "import", grant_id: null, title_key: "", learned_key: "" }]);
  });
});
