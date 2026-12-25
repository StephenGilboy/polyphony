// TON-0002, in Node: the Worker against the repo's own rules. The
// environments checker's conventions, the deploy guard refusing a config
// with Tonic's placeholders left in, Tonic on neither release list, and a scan
// of src/ for anything that writes, lists, fetches or judges claims itself.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = resolve(import.meta.dirname, "..", "..");
const repo = resolve(worker, "..", "..", "..");
const lib = join(repo, "development", "scripts", "environments", "lib");

type Rules = {
  checkWorker(component: string, config: unknown): { findings: unknown[] };
  deployConfigGaps(component: string, env: string, config: unknown, hosts: unknown): { ok: boolean; reasons?: string[] };
};
const rules = (await import(join(lib, "rules.mjs"))) as Rules;
const jsonc = (await import(join(lib, "jsonc.mjs"))) as { readJsonc(text: string): { ok: true; value: unknown } | { ok: false } };

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const sources = files(join(worker, "src")).filter((f) => f.endsWith(".ts"));
const text = (f: string): string => readFileSync(f, "utf8");

describe("the environments conventions and the deploy guard", () => {
  const read = jsonc.readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
  if (!read.ok) throw new Error("wrangler.jsonc doesn't parse");
  const raw = read.value;

  it("passes the environments checker", () => {
    expect(rules.checkWorker("motif-tonic", raw).findings).toEqual([]);
  });

  // TON-0005 PR 3: the frame is filled first, so with no deploy facts the guard stops there; the KV id would stop it next.
  it.each(["staging", "production"])("refuses to generate a %s deploy config while Tonic's frame and KV id are unfilled", (env) => {
    const hosts = { staging: { host: "staging.example.com", zone: "example.com" }, production: { host: "example.com", zone: "example.com" } };
    const r = rules.deployConfigGaps("motif-tonic", env, raw, hosts);
    expect(r.ok).toBe(false);
    expect(r.reasons).toContain("vars.TONIC_FRAME: {{tonic-frame}}: POLYPHONY_TONIC_FRAME is not set");
    // Its nightly copy is sealed to the recovery keys, so it doesn't deploy without them (OPS-0005).
    expect(r.reasons).toContainEqual(expect.stringContaining("POLYPHONY_BACKUP_RECIPIENTS"));
  });

  it("each environment names its own KV namespace id", () => {
    const c = raw as { kv_namespaces: { id: string }[]; env: Record<string, { kv_namespaces: { id: string }[] }> };
    const ids = [c.kv_namespaces[0]?.id, c.env["staging"]?.kv_namespaces[0]?.id, c.env["production"]?.kv_namespaces[0]?.id];
    expect(new Set(ids).size).toBe(3);
  });

  // CAD-0005: released to production with Cadence (TON-0005 PR 3 released it to staging only).
  it("Tonic is not held, and not staging-only", () => {
    const list = (f: string) => (JSON.parse(readFileSync(join(repo, "development", "scripts", "deploy", f), "utf8")) as { workers: string[] }).workers;
    expect(list("held.json")).not.toContain("motif-tonic");
    expect(list("staging-only.json")).not.toContain("motif-tonic");
  });
});

describe("security: the source writes KV only in the Owner's Tools, never fetches, and never judges claims itself", () => {
  it("has no put, delete or list call outside shell/owner.ts, and no fetch anywhere", () => {
    expect(sources.length).toBeGreaterThan(0);
    for (const f of sources) {
      const t = text(f);
      expect(t, f).not.toMatch(/\bfetch\(/);
      if (f.endsWith(join("shell", "owner.ts"))) continue;
      expect(t, f).not.toMatch(/\.(put|list)\(/);
      expect(t, f).not.toMatch(/(kv|PROFILE)\.delete\(/i);
    }
  });

  it("reaches the Owner's Tools (TON-0007) only after Counterpoint has granted the call", () => {
    const shell = text(join(worker, "src", "shell", "motif.ts"));
    const granted = shell.indexOf("authorizeCall(config.manifest, call, verified.value)");
    const owner = shell.indexOf("ownerAnswer(");
    expect(granted).toBeGreaterThan(0);
    expect(owner).toBeGreaterThan(granted);
    expect(shell.match(/ownerAnswer\(/g)).toHaveLength(1);
  });

  it("the claim and Scope check is Counterpoint's verifyClaims and authorizeCall (D-24), not Tonic's own", () => {
    const shell = text(join(worker, "src", "shell", "motif.ts"));
    expect(shell).toMatch(/verifyClaims\(s, config\.keys, MOTIF, now\)/);
    expect(shell).toMatch(/authorizeCall\(config\.manifest, call, verified\.value\)/);
    for (const f of sources) {
      const t = text(f);
      expect(t, f).not.toMatch(/\.scopes\b/);
      expect(t, f).not.toMatch(/required_scope/);
      expect(t, f).not.toMatch(/\.audience\b/);
    }
  });

  it("the publish key set is built only inside ProfileStore, and never passed to verifyClaims", () => {
    const store = text(join(worker, "src", "shell", "profile-store.ts"));
    expect(store).toMatch(/createVerifyingKeys\(PUBLISH_LABEL, entries\)/);
    expect(store).toMatch(/readonly #keys:/);
    expect(store).not.toMatch(/verifyClaims\(/);
    for (const f of sources) if (!f.endsWith("profile-store.ts")) expect(text(f), f).not.toMatch(/PUBLISH_LABEL/);
  });
});
