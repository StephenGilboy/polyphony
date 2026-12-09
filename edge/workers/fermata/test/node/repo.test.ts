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

  it("Fermata is held from every deploy until its config handover (FU-440)", () => {
    const held = JSON.parse(readFileSync(join(repo, "development", "scripts", "deploy", "held.json"), "utf8")) as { workers: string[] };
    expect(held.workers).toContain("fermata");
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
