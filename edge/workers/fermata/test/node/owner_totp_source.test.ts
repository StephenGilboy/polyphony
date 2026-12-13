// FER-0007 PR 2, in Node: the Owner code compare's shape. Every candidate
// step's code is computed and compared with workerd's timingSafeEqual,
// with no early exit and no plain string compare of the submitted code.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "..", "..", "src", "shell", "owner_grant", "totp.ts"), "utf8");
const matchStepAt = source.indexOf("export async function matchStep");
const matchStep = source.slice(matchStepAt, source.indexOf("\n}\n", matchStepAt) + 2);

describe("the Owner code compare", () => {
  it("security: compares in constant time and computes every candidate before answering", () => {
    expect(matchStep).toMatch(/timingSafeEqual/);
    expect(matchStep).not.toMatch(/===\s*code\b|\bcode\s*===|\.includes\(code\)|\.indexOf\(code\)/);
    expect(matchStep).not.toMatch(/\breturn\b[^;]*;\s*\n[\s\S]*\breturn\b/); // one return, after the loop
    expect(matchStep).not.toMatch(/\bbreak\b/);
  });
});
