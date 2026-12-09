// TON-0001: the exported JSON Schema can't drift from the parser, and the
// Glossary has the Profile context's words. Runs in Node: it reads files.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { profileJsonSchema } from "../../src/domain/shape.ts";

const pkg = resolve(import.meta.dirname, "..", "..");

describe("the Profile document's JSON Schema", () => {
  it("is exported to schema/ and equals what the parser's shape gives (run `pnpm run gen` after changing it)", () => {
    const committed = readFileSync(resolve(pkg, "schema", "profile-document.schema.json"), "utf8");
    expect(committed).toBe(`${JSON.stringify(profileJsonSchema(), null, 2)}\n`);
  });

  it("is closed at every depth", () => {
    const open: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v !== "object" || v === null) return;
      const rec = v as Record<string, unknown>;
      if (rec["type"] === "object" && rec["additionalProperties"] !== false) open.push(path);
      for (const [k, x] of Object.entries(rec)) walk(x, `${path}/${k}`);
    };
    walk(profileJsonSchema(), "#");
    expect(open).toEqual([]);
  });

  it("has no email, phone or address field anywhere (D-51)", () => {
    const text = JSON.stringify(profileJsonSchema());
    for (const field of ["email", "phone", "address", "birth", "manager"]) expect(text).not.toContain(`"${field}`);
  });
});

describe("the Glossary", () => {
  it("gains the Profile context's words", () => {
    const glossary = readFileSync(resolve(pkg, "..", "..", "..", "GLOSSARY.md"), "utf8");
    const section = /\n## Profile\n([\s\S]*?)(\n## |$)/.exec(glossary)?.[1] ?? "";
    for (const word of ["Profile document", "Profile version", "Profile section", "Source", "Owner's statement", "Review finding", "Content source", "Publish"]) {
      expect(section).toContain(`**${word}**`);
    }
  });
});
