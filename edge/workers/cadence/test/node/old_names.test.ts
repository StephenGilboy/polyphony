// FU-812 (CAD-0007 PR 2): the per-isolate manifest loader is gone. Its
// constants can't come back, no request-path code asks a Motif for its
// manifest (only the probe run does), and nothing imports a wait from the
// old loader's module. Fails while any of these is in src/.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = resolve(import.meta.dirname, "..", "..", "src");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
}

const sources = files(src).map((f) => ({ path: relative(src, f), text: readFileSync(f, "utf8") }));

describe("the retired manifest loader (FU-812)", () => {
  it("finds the sources it checks", () => {
    expect(sources.map((s) => s.path)).toContain("shell/registry/probe.ts");
  });

  it.each(["MANIFEST_TIMEOUT_MS", "MANIFEST_RETRY_MS"])("names %s nowhere in src/", (name) => {
    expect(sources.filter((s) => s.text.includes(name)).map((s) => s.path)).toEqual([]);
  });

  it("calls a Motif's manifest() only in the probe run", () => {
    expect(sources.filter((s) => /\.manifest\(/.test(s.text)).map((s) => s.path)).toEqual(["shell/registry/probe.ts"]);
  });

  it("imports no wait from shell/motifs.ts", () => {
    const fromMotifs = /import\s*\{([^}]*)\}\s*from\s*"[./]*\/?motifs\.ts"/g;
    const offenders = sources.filter((s) => [...s.text.matchAll(fromMotifs)].some((m) => /\bwithin\b/.test(m[1] ?? ""))).map((s) => s.path);
    expect(offenders).toEqual([]);
  });
});
