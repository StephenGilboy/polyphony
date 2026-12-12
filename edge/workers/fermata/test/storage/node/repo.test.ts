// FER-0002, in Node: Fermata's storage against the repo's own rules. The
// migrations pinned by hash, no other Worker bound to Fermata's database,
// Fermata's wrangler.jsonc naming its three databases, and a scan of src/
// for what Fermata's code must never do with SQL (D-245).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = resolve(import.meta.dirname, "..", "..", "..");
const workers = resolve(worker, "..");
const repo = resolve(workers, "..", "..");
const lib = join(repo, "development", "scripts", "environments", "lib");
const jsonc = (await import(join(lib, "jsonc.mjs"))) as { readJsonc(text: string): { ok: true; value: unknown } | { ok: false } };

// To change Fermata's storage, add migrations/NNNN_<name>.sql; these hashes never change.
const PINNED: Record<string, string> = {
  "0001_fermata_storage.sql": "6d85def1aec1c816bc12592ebab21eff0d1c7f99330971f66ee5c044c420c3e4",
  "0002_sign_in_links.sql": "d95a89422a2a5d114383416e4dafef96e8d3363f45fea240dec3aba46b95ea38",
  "0003_audit_one_end.sql": "b105ae28ab433c01f508bf906d2712b2cb294ae9c5d305720760e1e94510db84",
  "0004_sign_in_link_request.sql": "bf073b60644ac5063ff283e9080460b8e3853ca274d0ac85151ef9bd99c3ff47",
  "0005_grants.sql": "066a34f12347881d3b7db7b40d6a72d77b884241b5c84040287405dc9925a551",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

type D1Entry = { binding?: string; database_name?: string; database_id?: string; migrations_dir?: string };
type Config = { d1_databases?: D1Entry[]; env?: Record<string, { d1_databases?: D1Entry[] }> };

function config(dir: string): { text: string; value: Config } {
  const text = readFileSync(join(dir, "wrangler.jsonc"), "utf8");
  const read = jsonc.readJsonc(text);
  if (!read.ok) throw new Error(`${dir}/wrangler.jsonc doesn't parse`);
  return { text, value: read.value as Config };
}

function d1Entries(c: Config): D1Entry[] {
  return [...(c.d1_databases ?? []), ...Object.values(c.env ?? {}).flatMap((e) => e.d1_databases ?? [])];
}

describe("Fermata's migrations", () => {
  it("are pinned: a later story adds a migration, never edits one", () => {
    const dir = join(worker, "migrations");
    const present = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const [name, sha] of Object.entries(PINNED)) {
      expect(present, name).toContain(name);
      expect(createHash("sha256").update(readFileSync(join(dir, name))).digest("hex"), name).toBe(sha);
    }
    for (const f of present) expect(f).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
  });

  it("hold no transaction statements (D1 refuses them) and insert no rows", () => {
    for (const name of Object.keys(PINNED)) {
      const sql = readFileSync(join(worker, "migrations", name), "utf8").replace(/--.*$/gm, "");
      expect(sql, name).not.toMatch(/\b(BEGIN\s+TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT)\b/i);
      expect(sql, name).not.toMatch(/\bINSERT\s+(OR\s+\w+\s+)?INTO\b/i);
      expect(sql, name).not.toMatch(/\bPRAGMA\b/i);
    }
  });
});

describe("Fermata's database binding", () => {
  it("names polyphony-fermata-<env> per environment, a synthetic local id and placeholders the deploy guard refuses", () => {
    const c = config(worker).value;
    expect(c.d1_databases).toEqual([
      { binding: "DB", database_name: "polyphony-fermata-local", database_id: expect.stringMatching(/^[0-9a-f-]{36}$/), migrations_dir: "migrations" },
    ]);
    for (const env of ["staging", "production"]) {
      expect(c.env?.[env]?.d1_databases, env).toEqual([
        { binding: "DB", database_name: `polyphony-fermata-${env}`, database_id: `{{fermata-d1-id-${env}}}`, migrations_dir: "migrations" },
      ]);
    }
  });

  it("its local id is used by no other Worker", () => {
    const local = config(worker).value.d1_databases?.[0]?.database_id ?? "";
    for (const dir of readdirSync(workers)) {
      if (dir === "fermata" || !statSync(join(workers, dir)).isDirectory()) continue;
      expect(config(join(workers, dir)).text, dir).not.toContain(local);
    }
  });
});

describe("security: no Worker but Fermata binds Fermata's D1 database", () => {
  it("given every other Worker's wrangler.jsonc, when read, then none binds polyphony-fermata-* or names a fermata database placeholder", () => {
    const others = readdirSync(workers).filter((d) => d !== "fermata" && statSync(join(workers, d)).isDirectory());
    expect(others.length).toBeGreaterThan(0);
    for (const dir of others) {
      const { text, value } = config(join(workers, dir));
      for (const d of d1Entries(value)) {
        expect(d.database_name ?? "", dir).not.toMatch(/^polyphony-fermata-/);
        expect(d.database_id ?? "", dir).not.toMatch(/fermata/i);
      }
      expect(text, dir).not.toMatch(/\{\{\s*fermata-d1-id/);
    }
  });
});

describe("security: Fermata's code and SQL", () => {
  const sources = files(join(worker, "src")).filter((f) => f.endsWith(".ts"));
  const storage = sources.filter((f) => f.includes(join("src", "shell", "storage")));
  const text = (f: string): string => readFileSync(f, "utf8");

  it("never opens a D1 session (read replicas can be stale), never calls exec, never issues a PRAGMA", () => {
    expect(storage.length).toBeGreaterThan(0);
    for (const f of sources) {
      const t = text(f);
      expect(t, f).not.toMatch(/withSession/);
      expect(t, f).not.toMatch(/\.exec\s*\(/);
      expect(t, f).not.toMatch(/\bPRAGMA\b/i);
    }
  });

  it("holds no DDL outside migrations/", () => {
    for (const f of sources) {
      expect(text(f), f).not.toMatch(/\b(CREATE|DROP|ALTER)\s+(TABLE|TRIGGER|INDEX|VIEW|VIRTUAL)\b/i);
    }
  });

  it("builds no SQL from strings: every prepare takes one literal, with no template or concatenation", () => {
    for (const f of storage) {
      const t = text(f);
      expect(t, f).not.toMatch(/`/);
      const calls = t.match(/\.prepare\(/g) ?? [];
      const literal = t.match(/\.prepare\(\s*"[^"\n]*"\s*,?\s*\)/g) ?? [];
      expect(literal.length, f).toBe(calls.length);
      expect(t, f).not.toMatch(/"\s*\+\s*\w|\w\s*\+\s*"/);
    }
  });

  it("never retries a write and keeps no value in a log line", () => {
    for (const f of storage) {
      const t = text(f);
      expect(t, f).not.toMatch(/retry|retries|attempt/i);
      expect(t, f).not.toMatch(/console\./);
    }
  });
});
