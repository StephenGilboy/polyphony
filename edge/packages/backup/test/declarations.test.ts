// Each component's declaration against what the component really has. A new
// table, key or generated secret nobody decided about fails here.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_TABLE, SCHEMA_SQL, SECRETS, type SchemaRow, countRows, floorIn, floorSql, ownTables, undeclaredTables } from "../src/index.ts";
import { COMPONENTS, WITH_D1, d1Of, databases, dump, fermata, fugue, rows, tonic } from "./fixtures/world.ts";
import { INDEX_KEY, PAGE_INDEX_KEY } from "../../../workers/motif-fugue/src/domain/storage-keys.ts";

/** Fermata's tables that hold a Subject: its safety log replays Forget me over them (D-396, PR 7). */
const FORGETTABLE = ["subjects", "audit_log", "owner_totp_state", "owner_totp_enrolments", "owner_backup_sets"];
/** The Owner's own SubjectId only. */
const OWNER_ONLY = ["curation_log"];

describe("Given a component's real migrations", () => {
  it.each(WITH_D1.map((d) => [d.component, d] as const))("%s: every table is either copied or left out with a reason", async (_, d) => {
    const { db } = await databases(d);
    const schema = (await rows(db, SCHEMA_SQL)) as unknown as SchemaRow[];
    const store = d1Of(d);
    expect(undeclaredTables(store, schema)).toEqual([]);
    const real = ownTables(schema).map((t) => t.name).filter((n) => n !== MIGRATIONS_TABLE);
    expect([...store.tables, ...Object.keys(store.leftOut)].toSorted()).toEqual(real.toSorted());
  });

  it.each(WITH_D1.map((d) => [d.component, d] as const))("%s: a migrated database nobody has used counts as empty", async (_, d) => {
    const { db } = await databases(d);
    expect(countRows(d1Of(d), (await dump(d, db)).tables)).toBe(0);
  });

  it.each(WITH_D1.map((d) => [d.component, d] as const))("%s: a copied table that names a person has a way to forget them", async (_, d) => {
    const { db } = await databases(d);
    const named = (await rows(db, "SELECT DISTINCT m.name AS tbl FROM sqlite_master m JOIN pragma_table_xinfo(m.name) c WHERE m.type = 'table' AND m.name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND c.name IN ('subject', 'subject_id', 'owner_subject', 'sender_key', 'ip_key', 'email')")).map((r) => String(r["tbl"]));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((t) => d1Of(d).tables.includes(t) && ![...FORGETTABLE, ...OWNER_ONLY].includes(t))).toEqual([]);
  });
});

describe("Given every Worker that binds a store", () => {
  it("then it has a declaration, or a reason not to", () => {
    const without: Record<string, string> = {
      backup: "it holds the copies themselves",
      cadence: "its registry is rebuilt by the probe",
      "mail-capture": "staging's test mail only",
      "motif-antiphon": "held from every deploy; FU-871 adds it before that ends",
      overture: "its counters reset, and its Copy of the home Page is made again from Fugue's answer (D-402)",
    };
    expect([...COMPONENTS.map((d) => d.component), ...Object.keys(without)].toSorted()).toEqual((env["WORKERS_WITH_STORES"] as string[]).toSorted());
  });
});

describe("Given the deploy's list of Worker secrets", () => {
  const deployed = env["DEPLOY_SECRETS"] as Record<string, { name: string; kind: string }[]>;
  it.each(COMPONENTS.map((d) => [d.component, d] as const))("%s: every secret is either sealed into the copy or left out with a reason", (_, d) => {
    expect([...d.secrets, ...Object.keys(d.secretsLeftOut)].toSorted()).toEqual((deployed[d.component] ?? []).map((s) => s.name).toSorted());
  });
});

describe("Given the keys a component writes", () => {
  it("Fermata: every kind of key the OAuth library uses is decided about", () => {
    const kv = fermata.stores.find((s) => s.kind === "kv");
    if (kv?.kind !== "kv") throw new Error("no KV");
    const declared = [...kv.prefixes, ...Object.keys(kv.leftOut)];
    // Not keys: list cursors, the text a key is hashed from, OAuth's own URNs and the library's name for its cache.
    const notKeys = ["grants:", "tokens:", "oauth-transaction-key:", "urn:", "workers-oauth-provider:"];
    expect([...declared, ...notKeys].toSorted()).toEqual((env["OAUTH_KEY_LIKE"] as string[]).toSorted());
  });

  it("no Grant or token is ever in what Fermata copies", () => {
    expect(fermata.stores.flatMap((s) => (s.kind === "kv" ? s.prefixes : []))).toEqual(["client:"]);
  });

  it("no store takes the name of the secrets part", () => {
    for (const d of COMPONENTS) expect(d.stores.map((s) => s.store)).not.toContain(SECRETS);
  });

  it("Fugue's database is copied before its bucket, so its floor is never above the index beside it", () => {
    expect(fugue.stores.map((s) => s.kind)).toEqual(["d1", "r2"]);
  });

  it("every signed index has a floor to miss it by, in a database copied before it, whose row a migration makes", async () => {
    for (const d of COMPONENTS) {
      for (const [i, s] of d.stores.entries()) {
        for (const p of s.kind === "d1" ? [] : (s.pointers ?? [])) {
          // Tonic has one store and no database: its KV is empty or it isn't.
          if (d === tonic) continue;
          const at = d.stores.slice(0, i).find((x) => x.store === p.floor?.store);
          if (at?.kind !== "d1" || p.floor === undefined) throw new Error(`${d.component}: ${p.key} has no floor`);
          expect(at.tables).toContain(p.floor.table);
          expect(at.seeded).toContain(p.floor.table);
          const { db } = await databases(d);
          expect(await rows(db, floorSql(p.floor.table))).toEqual([{ floor: "0" }]);
          expect(floorIn(await dump(d, db), p.floor.table)).toBe(0);
        }
      }
    }
    expect(fugue.stores.flatMap((s) => (s.kind === "d1" ? [] : (s.pointers ?? []).map((p) => [p.key, p.floor?.table])))).toEqual([[INDEX_KEY, "index_state"], [PAGE_INDEX_KEY, "page_index_state"]]);
  });

  it("only a store that may be empty in good health says so", () => {
    const allowed = COMPONENTS.flatMap((d) => d.stores.filter((s) => s.mayBeEmpty === true).map((s) => `${d.component}/${s.store}`));
    expect(allowed).toEqual(["fermata/clients", "fermata/safety"]);
    expect(tonic.stores).toHaveLength(1);
    // Client registration is open, so anyone can fill it, and a restore never replays a safety log that came from a copy: the two a copy may go without.
    const spare = COMPONENTS.flatMap((d) => d.stores.filter((s) => s.kind !== "d1" && s.spareWhenTooLarge === true).map((s) => `${d.component}/${s.store}`));
    expect(spare).toEqual(["fermata/clients", "fermata/safety"]);
  });
});
