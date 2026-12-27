// REP-0003, in Node: the Worker against the repo's own rules. Every
// call checked by the shared pipeline, the first migration pinned, the
// environments checker's conventions, the deploy guard refusing a config
// with Repertoire's database placeholders left in, deployed to staging and
// production, and no Viewer spelled in TypeScript (FU-789).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = resolve(import.meta.dirname, "..", "..");
const repo = resolve(worker, "..", "..", "..");
const lib = join(repo, "development", "scripts", "environments", "lib");

// The environments scripts are plain .mjs with no declarations: loaded by path, typed here.
type Rules = {
  checkWorker(component: string, config: unknown): { findings: unknown[] };
  deployConfigGaps(component: string, env: string, config: unknown, hosts: unknown, facts?: unknown): { ok: boolean; reasons?: string[] };
};
const rules = (await import(join(lib, "rules.mjs"))) as Rules;
const jsonc = (await import(join(lib, "jsonc.mjs"))) as { readJsonc(text: string): { ok: true; value: unknown } | { ok: false } };

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("security: the shared pipeline checks every call (KIT-0002)", () => {
  it("no source file checks claims or a Tool's Scope itself", () => {
    for (const f of walk(join(worker, "src"))) expect(/verifyClaims|authorizeCall/.test(readFileSync(f, "utf8")), f).toBe(false);
  });
});

describe("the migrations", () => {
  it("is pinned: a later story adds a migration, never edits this one", () => {
    const sql = readFileSync(join(worker, "migrations", "0001_repertoire.sql"));
    // To change Repertoire's storage, add migrations/0002_*.sql; this hash never changes.
    expect(createHash("sha256").update(sql).digest("hex")).toBe(MIGRATION_0001_SHA256);
  });

  it("the curation migration (REP-0005) is pinned too: a later story adds 0003, never edits this one", () => {
    const sql = readFileSync(join(worker, "migrations", "0002_curation.sql"));
    expect(createHash("sha256").update(sql).digest("hex")).toBe(MIGRATION_0002_SHA256);
  });

  it("the third, on who made a Proposal (REP-0004), is pinned too: a later story adds 0004, never edits this one", () => {
    const sql = readFileSync(join(worker, "migrations", "0003_handed_in.sql"));
    expect(createHash("sha256").update(sql).digest("hex")).toBe(MIGRATION_0003_SHA256);
  });
});

describe("the environments conventions and the deploy guard", () => {
  const read = jsonc.readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
  if (!read.ok) throw new Error("wrangler.jsonc doesn't parse");
  const raw = read.value;

  it("passes the environments checker", () => {
    expect(rules.checkWorker("motif-repertoire", raw).findings).toEqual([]);
  });

  it.each(["staging", "production"])("refuses to generate a %s deploy config while Repertoire's database id is a placeholder", (env) => {
    const hosts = { staging: { host: "staging.example.com", zone: "example.com" }, production: { host: "example.com", zone: "example.com" } };
    // The Owner SubjectId is filled from the deploy's facts, as Fermata's; the D1 id is still a placeholder.
    const facts = { ownerSubjectId: `${"R".repeat(42)}E` };
    expect(rules.deployConfigGaps("motif-repertoire", env, raw, hosts).reasons).toContainEqual(expect.stringContaining("OWNER_SUBJECT_ID"));
    const r = rules.deployConfigGaps("motif-repertoire", env, raw, hosts, facts);
    expect(r.ok).toBe(false);
    expect(r.reasons).not.toContainEqual(expect.stringContaining("OWNER_SUBJECT_ID"));
    expect(r.reasons).toContain(
      `env.${env}.d1_databases[0].database_id: {{repertoire-d1-id-${env}}} needs the environment's storage ids (POLYPHONY_STORAGE_IDS, from OpenTofu's storage output)`,
    );
    // Its nightly copy is sealed to the recovery keys, so it doesn't deploy without them (OPS-0005).
    expect(r.reasons).toContainEqual(expect.stringContaining("POLYPHONY_BACKUP_RECIPIENTS"));
  });

  it("deploys to staging and production (REP-0010), neither held nor staging-only, with nothing left to prepare without deploying", () => {
    const deploy = join(repo, "development", "scripts", "deploy");
    const held = JSON.parse(readFileSync(join(deploy, "held.json"), "utf8")) as { workers: string[]; prepare_storage?: string[] };
    const stagingOnly = JSON.parse(readFileSync(join(deploy, "staging-only.json"), "utf8")) as { workers: string[] };
    expect(held.workers).not.toContain("motif-repertoire");
    expect(held.prepare_storage ?? []).toEqual([]);
    expect(stagingOnly.workers).not.toContain("motif-repertoire");
  });
});

describe("security: the Viewer is worked out only in Rust (plan drift 4, FU-789)", () => {
  it("no source file spells a Viewer value or reads a caller from Tool arguments", () => {
    for (const f of walk(join(worker, "src"))) {
      const text = readFileSync(f, "utf8");
      expect(/\b(owner|visitor|chat)\s*:\s*\{/.test(text), f).toBe(false);
      expect(/ViewerWire|\blessons\(|\blookup\(/.test(text), f).toBe(false);
    }
  });

  it("the caller's owner is read only from env.OWNER_SUBJECT_ID", () => {
    const motif = readFileSync(join(worker, "src", "shell", "motif.ts"), "utf8");
    expect(motif.match(/owner:\s*[^,}]+/g)).toEqual(["owner: ownerValue(env.OWNER_SUBJECT_ID)"]);
  });
});

const MIGRATION_0001_SHA256 = "d73821491fb905eefee97cd8650a836a843ca4c49aefdb352873a682e7e4b418";
const MIGRATION_0003_SHA256 = "2b9587c95eeef7a74ca4d6fc498e3893cab55ba77117cd34d2fd80cbac72993e";
const MIGRATION_0002_SHA256 = "244eaa2e494873c767dc6b6a981f0fb1af93f69ab6742cc89e1d8c25e52b51c9";
