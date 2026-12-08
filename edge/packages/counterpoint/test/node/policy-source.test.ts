// CTR-0005: "every decision made in WASM and none re-implemented in TS". The
// package's own source holds no Scope string, no email rule and no Owner
// comparison: those are Counterpoint's (D-24). Runs in Node, which can read
// the source files.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..", "..", "src");
const handWritten = readdirSync(src)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => [f, readFileSync(join(src, f), "utf8")] as const);

describe("security: the TypeScript package decides no access", () => {
  it("holds no Scope string literal", () => {
    expect(handWritten.length).toBeGreaterThan(0);
    for (const [name, text] of handWritten) {
      const literals = text.match(/(["'`])[a-z][a-z0-9_]*:[a-z][a-z0-9_]*\1/g) ?? [];
      expect(literals, name).toEqual([]);
      expect(text, name).not.toMatch(/offline_access/);
    }
  });

  it("holds no email rule and no Owner comparison", () => {
    for (const [name, text] of handWritten) {
      expect(text, name).not.toMatch(/toLowerCase|toLocaleLowerCase|normalize\(/);
      expect(text, name).not.toMatch(/(owner|subject)\w*\s*[!=]==?\s*(owner|subject)/i);
      expect(text, name).not.toMatch(/["']chat["']/);
    }
  });
});
