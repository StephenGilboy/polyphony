// The picture shared links show (OVT-0016), as a file: nothing in it but
// pixels, and nothing of an Owner in what draws it (D-104). Whether it
// answers as the pages say is in test/head.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = readFileSync(new URL("../../public/connect/assets/preview.png", import.meta.url));
const script = readFileSync(new URL("../../scripts/preview.ts", import.meta.url), "utf8");

describe("security: given the committed picture", () => {
  it("then it holds pixels and no text, date or other data beside them, and is small enough for every preview service", () => {
    const parts: string[] = [];
    let at = 8;
    while (at < file.length) {
      parts.push(file.toString("latin1", at + 4, at + 8));
      at += 12 + file.readUInt32BE(at);
    }
    expect([...new Set(parts)]).toEqual(["IHDR", "IDAT", "IEND"]);
    expect(at).toBe(file.length);
    expect(file.length).toBeLessThan(1_000_000);
  });

  it("then the script that draws it reads the icon, a font and the fixed words, and no config", () => {
    expect([...script.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["node:fs", "node:url", "@playwright/test", "../src/domain/head.ts"]);
    expect(script.match(/readFileSync\(([^)]*)\)/g)).toEqual(["readFileSync(font)", 'readFileSync(new URL("favicon.svg", ASSETS)']);
  });
});
