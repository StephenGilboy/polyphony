// FER-0001, in Node: Fermata against the repo's own rules. The environments
// checker's conventions, Fermata on the held list, and a scan of src/: the
// domain does no IO, and the shell makes no access decision of its own.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = resolve(import.meta.dirname, "..", "..");
const repo = resolve(worker, "..", "..", "..");
const lib = join(repo, "development", "scripts", "environments", "lib");

type Rules = { checkWorker(component: string, config: unknown): { findings: unknown[] } };
const rules = (await import(join(lib, "rules.mjs"))) as Rules;
const jsonc = (await import(join(lib, "jsonc.mjs"))) as { readJsonc(text: string): { ok: true; value: unknown } | { ok: false } };

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const sources = files(join(worker, "src")).filter((f) => f.endsWith(".ts"));
const domain = sources.filter((f) => f.includes(`${join("src", "domain")}`));
const shell = sources.filter((f) => !domain.includes(f));
const text = (f: string): string => readFileSync(f, "utf8");

describe("the environments conventions", () => {
  it("passes the environments checker", () => {
    const read = jsonc.readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
    if (!read.ok) throw new Error("wrangler.jsonc doesn't parse");
    expect(rules.checkWorker("fermata", read.value).findings).toEqual([]);
  });

  it("Fermata is released to production (CAD-0005): not held, not staging-only, with no storage step of its own left (FU-470, D-318)", () => {
    const held = JSON.parse(readFileSync(join(repo, "development", "scripts", "deploy", "held.json"), "utf8")) as { workers: string[]; prepare_storage?: string[] };
    expect(held.workers).not.toContain("fermata");
    // FUG-0011 PR 3: staging prepares held Fugue's storage; Fermata, released, has no storage step.
    expect(held.prepare_storage ?? []).not.toContain("fermata");
    const stagingOnly = JSON.parse(readFileSync(join(repo, "development", "scripts", "deploy", "staging-only.json"), "utf8")) as { workers: string[] };
    expect(stagingOnly.workers).not.toContain("fermata");
  });

  it("asks for global_fetch_strictly_public in every environment (CIMD needs it; the library only warns without it)", () => {
    const read = jsonc.readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
    if (!read.ok) throw new Error("wrangler.jsonc doesn't parse");
    const c = read.value as { compatibility_flags?: string[]; env?: Record<string, { compatibility_flags?: string[] }> };
    expect(c.compatibility_flags).toContain("global_fetch_strictly_public");
    for (const e of ["staging", "production"]) expect(c.env?.[e]?.compatibility_flags ?? c.compatibility_flags, e).toContain("global_fetch_strictly_public");
  });

  it("adds migration 0003, the one-end-entry-per-Grant index (D-255)", () => {
    const sql = readFileSync(join(worker, "migrations", "0003_audit_one_end.sql"), "utf8");
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS audit_log_one_end ON audit_log \(grant_id\) WHERE event IN \('revoked', 'expired'\)/);
  });
});

describe("security: the TokenAuthority entrypoint (security line 7)", () => {
  const workersDir = join(repo, "edge", "workers");
  type Svc = { binding?: string; service?: string; entrypoint?: string };
  const services = (c: { services?: Svc[]; env?: Record<string, { services?: Svc[] }> }): Svc[] => [...(c.services ?? []), ...Object.values(c.env ?? {}).flatMap((e) => e.services ?? [])];

  it("given every Worker's wrangler.jsonc, then none but Cadence's binds Fermata or one of its entrypoints for Cadence, except the backup Worker's, which binds only Backup (OPS-0005)", () => {
    const dirs = readdirSync(workersDir).filter((d) => statSync(join(workersDir, d)).isDirectory());
    expect(dirs.length).toBeGreaterThan(1);
    for (const d of dirs) {
      const read = jsonc.readJsonc(readFileSync(join(workersDir, d, "wrangler.jsonc"), "utf8"));
      if (!read.ok) throw new Error(`${d}: wrangler.jsonc doesn't parse`);
      for (const s of services(read.value as never)) {
        if (d === "backup") {
          expect(s.entrypoint, `${d} binds ${s.service}`).toBe("Backup");
          continue;
        }
        const reachesFermata = (s.service ?? "").startsWith("polyphony-fermata-") || s.entrypoint === "TokenAuthority" || s.entrypoint === "OwnerPages";
        if (reachesFermata) expect(d, `${d} binds ${s.service}`).toBe("cadence");
      }
    }
  });

  it("given Fermata's default export, then it is a plain fetch handler with no RPC method", () => {
    const index = text(join(worker, "src", "index.ts"));
    expect(index).toMatch(/export \{ TokenAuthority \}/);
    expect(index).toMatch(/export \{ OwnerPages \}/);
    expect(index).not.toMatch(/validateToken|recordLastUsed|lockdownState|openConfirmation|useConfirmation/);
    const authority = text(join(worker, "src", "shell", "oauth", "authority.ts"));
    expect(authority).toMatch(/export class TokenAuthority extends WorkerEntrypoint/);
  });

  it("given the shell's sign-in seam, then production's entry point uses the email sign-in and nothing imports the testkit", () => {
    const index = text(join(worker, "src", "index.ts"));
    expect(index).toMatch(/fermataApp\(emailSignIn\(\), fetchTeamCerts\)/);
    for (const f of sources) expect(text(f), f).not.toMatch(/TODO\(FER-0003\)/);
    for (const f of sources) expect(text(f), f).not.toMatch(/testkit/);
  });
});

describe("security: domain and shell", () => {
  it("the domain holds no IO: no fetch, crypto, console, clock, randomness or cloudflare: import", () => {
    expect(domain.length).toBeGreaterThan(0);
    for (const f of domain) {
      const t = text(f);
      expect(t, f).not.toMatch(/\bfetch\(|crypto\.|console\.|Date\.now|new Date|Math\.random|performance\.now/);
      expect(t, f).not.toMatch(/from\s+["'](cloudflare:|node:|\.\.\/shell)/);
    }
  });

  it("the shell makes no access decision of its own: Owner and lifetime rules are Counterpoint's", () => {
    expect(shell.length).toBeGreaterThan(0);
    for (const f of [...shell, ...domain]) {
      const t = text(f);
      // No Owner comparison, no email rule, no lifetime arithmetic.
      expect(t, f).not.toMatch(/(owner|subject)\w*\s*[!=]==?\s*(owner|subject)/i);
      expect(t, f).not.toMatch(/toLowerCase|toLocaleLowerCase|normalize\(|\.trim\(/);
      expect(t, f).not.toMatch(/["']Owner["']\s*:|kind\s*===?\s*["']Owner["']/);
      expect(t, f).not.toMatch(/sign_in_link\s*[+<>]|access_token\s*[+<>]|grant_(visitor|owner)\s*[+<>]/);
    }
    const startup = text(join(worker, "src", "shell", "startup.ts"));
    expect(startup).toMatch(/importSubjectPepper\(/);
    expect(startup).toMatch(/deriveSubjectId\(/);
    expect(startup).toMatch(/isOwner\(/);
    expect(startup).toMatch(/subjectKind\(/);
  });

  it("the source never fetches, and holds no figure for a lifetime", () => {
    for (const f of sources) {
      const t = text(f);
      expect(t, f).not.toMatch(/\bfetch\(\s*["'`h]/);
      expect(t, f).not.toMatch(/\b(900|3600|86400|2592000)\b/);
    }
  });
});
