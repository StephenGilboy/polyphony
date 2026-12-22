// The bootstrap makes the recovery keys without a package (D-397), so its
// keys are held here against age-encryption and this package's own checks.
import { Decrypter, generateX25519Identity, identityToRecipient } from "age-encryption";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain script, with no types.
import * as keys from "../../../../development/scripts/backup/lib/recovery-keys.mjs";
import { open, seal } from "../src/shell/seal.ts";

describe("Given a recovery key the bootstrap makes", () => {
  it("age derives the same public half, for its own keys too", async () => {
    for (const identity of [keys.newIdentity(), keys.newIdentity(), await generateX25519Identity()]) {
      expect(keys.isIdentity(identity)).toBe(true);
      expect(keys.recipientOf(identity)).toBe(await identityToRecipient(identity));
    }
  });

  it("a part sealed to the Owner's and GitHub's public halves opens with either key alone", async () => {
    const owner = keys.newIdentity(), github = keys.newIdentity();
    const sealed = await seal(new TextEncoder().encode("a part"), [keys.recipientEntry("owner", owner), keys.recipientEntry("github", github)]);
    for (const k of [owner, github]) expect(new TextDecoder().decode(await open(sealed, k))).toBe("a part");
    const other = new Decrypter();
    other.addIdentity(keys.newIdentity());
    await expect(other.decrypt(sealed)).rejects.toThrow();
  });
});
