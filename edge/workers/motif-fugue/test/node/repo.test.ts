// FUG-0003, in Node: the Worker against the repo's own rules. The copied
// call rules unchanged, the first migration pinned, the
// environments checker's conventions, and the deploy guard refusing a
// config with Fugue's database placeholders left in.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { CONFIG } from "../fixtures/config.ts";

const worker = resolve(import.meta.dirname, "..", "..");
const repo = resolve(worker, "..", "..", "..");
const lib = join(repo, "development", "scripts", "environments", "lib");

// The environments scripts are plain .mjs with no declarations: loaded by path, typed here.
type Rules = {
  checkWorker(component: string, config: unknown): { findings: unknown[] };
  deployConfigFor(component: string, env: string, config: unknown, hosts: unknown, facts?: unknown): { ok: boolean; reason?: string };
};
const rules = (await import(join(lib, "rules.mjs"))) as Rules;
const jsonc = (await import(join(lib, "jsonc.mjs"))) as { readJsonc(text: string): { ok: true; value: unknown } | { ok: false } };

describe("the copied call rules", () => {
  it("are still the ones @polyphony/motif took over, until this Motif moves onto it (KIT-0002 PR 4)", () => {
    const copy = readFileSync(join(worker, "src", "domain", "call.ts"));
    expect(createHash("sha256").update(copy).digest("hex")).toBe("56a7c8a88fe2a8c7dc0b427fc7d716d999b012aaa26ecd78145c05fc418fa032");
  });
});

describe("the first migration", () => {
  it("is pinned: a later story adds a migration, never edits this one", () => {
    const sql = readFileSync(join(worker, "migrations", "0001_fugue.sql"));
    // To change Fugue's storage, add migrations/0002_*.sql; this hash never changes.
    expect(createHash("sha256").update(sql).digest("hex")).toBe(MIGRATION_0001_SHA256);
  });
});

describe("the environments conventions and the deploy guard", () => {
  const read = jsonc.readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
  if (!read.ok) throw new Error("wrangler.jsonc doesn't parse");
  const raw = read.value;

  it("passes the environments checker", () => {
    expect(rules.checkWorker("motif-fugue", raw).findings).toEqual([]);
  });

  it.each(["staging", "production"])("refuses to generate a %s deploy config while Fugue's database id is a placeholder", (env) => {
    const hosts = { staging: { host: "staging.example.com", zone: "example.com" }, production: { host: "example.com", zone: "example.com" } };
    // Every other placeholder filled (a synthetic Owner SubjectId, and FUG-0011 PR 3's composed
    // config from the fixture's own members and sources), so only the database id is left.
    const { frame, readers, ...rest } = CONFIG;
    const own = { ...rest, frame: { about: frame.about, licence: { url: frame.licence.url, notice: frame.licence.notice } }, readers: { response_max_chars: readers.response_max_chars, display_name_max_chars: readers.display_name_max_chars, featured_max_chars: readers.featured_max_chars } };
    const facts = {
      ownerSubjectId: `${"O".repeat(42)}A`,
      fugueConfig: JSON.stringify(own),
      contentLicence: frame.licence.name,
      licenceRequestPointer: frame.licence.requests,
      tonicFrame: JSON.stringify({ owner: readers.protected_names[0], about: "Tonic answers about the Owner's work.", source: frame.source }),
      ownerDisplayName: readers.protected_names[0],
      siteName: readers.protected_names[1],
    };
    const r = rules.deployConfigFor("motif-fugue", env, raw, hosts, facts);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`{{fugue-d1-id-${env}}}`);
  });

  type Level = { vars: Record<string, string>; queues: { producers: { binding: string; queue: string }[] } };
  const level = (env?: string): Level => {
    const top = raw as Level & { env: Record<string, Level> };
    return env === undefined ? top : (top.env[env] as Level);
  };

  it("opens readers' Responses in local and staging and closes them in production (FUG-0011, D-389)", () => {
    const vars = (env?: string) => level(env).vars;
    expect(vars()["FUGUE_RESPONSES"]).toBe("open");
    expect(vars("staging")["FUGUE_RESPONSES"]).toBe("open");
    expect(vars("production")["FUGUE_RESPONSES"]).toBe("closed");
  });

  it.each(["staging", "production"])("takes %s's issuer and Owner SubjectId from the deploy's placeholders, as Fermata does", (env) => {
    const vars = level(env).vars;
    expect(vars["CADENCE_ISSUER"]).toBe("{{mcp-url}}");
    expect(vars["OWNER_SUBJECT_ID"]).toBe("{{owner-subject-id}}");
    // FUG-0011 PR 3: Fugue's config, composed by the deploy; local takes it from .dev.vars.
    expect(vars["FUGUE_CONFIG"]).toBe("{{fugue-config}}");
    expect(level().vars["FUGUE_CONFIG"]).toBeUndefined();
  });

  it.each([["local", undefined], ["staging", "staging"], ["production", "production"]] as const)("binds %s's moderation Queue by the storage module's name", (name, env) => {
    expect(level(env).queues.producers).toEqual([{ binding: "MODERATION", queue: `polyphony-fugue-${name}` }]);
  });

  it("reads the same through Wrangler", () => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), env: "staging" }, { hideWarnings: true });
    expect(config.d1_databases[0]?.database_id).toBe("{{fugue-d1-id-staging}}");
  });
});

const MIGRATION_0001_SHA256 = "c9c245f06547267382ac38ad89915a802886b8a7822d1fc3949208042767a629";
