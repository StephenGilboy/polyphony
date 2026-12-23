// The bootstrap makes the recovery keys without a package (D-397, D-437), so
// what it makes is held here against age-encryption and the standard tool.
// In Node, because only the bootstrap makes public halves: the Workers
// runtime has no SHAKE-256 and never needs it.
import { createHash } from "node:crypto";
import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain script, with no types.
import * as keys from "../../../../../development/scripts/backup/lib/recovery-keys.mjs";
import { open, seal } from "../../src/shell/seal.ts";
import { FIXED_KEY, FIXED_PART, FIXED_RECIPIENT_SHA256, FIXED_TEXT } from "../fixtures/standard-tool.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("Given a recovery key the bootstrap makes", () => {
  it("then age gives it the same public half, and the bootstrap gives age's own keys theirs", async () => {
    for (let i = 0; i < 25; i++) {
      for (const identity of [keys.newIdentity(), await generateHybridIdentity()]) {
        expect(identity).toMatch(/^AGE-SECRET-KEY-PQ-1/);
        expect(keys.isIdentity(identity)).toBe(true);
        expect(keys.recipientOf(identity)).toBe(await identityToRecipient(identity));
      }
    }
  });

  it("then a part sealed to the Owner's and GitHub's public halves opens with either key alone", async () => {
    const owner = keys.newIdentity(), github = keys.newIdentity();
    const sealed = await seal(new TextEncoder().encode("a part"), [keys.recipientEntry("owner", owner), keys.recipientEntry("github", github)]);
    for (const k of [owner, github]) expect(text(await open(sealed, k))).toBe("a part");
    await expect(open(sealed, keys.newIdentity())).rejects.toThrow(/doesn't open/);
  });
});

describe("Given a key and a part made with the standard age tool", () => {
  it("then the bootstrap gives the key the tool's public half, and the part still opens", async () => {
    expect(createHash("sha256").update(keys.recipientOf(FIXED_KEY)).digest("hex")).toBe(FIXED_RECIPIENT_SHA256);
    expect(text(await open(FIXED_PART, FIXED_KEY))).toBe(FIXED_TEXT);
  });
});
