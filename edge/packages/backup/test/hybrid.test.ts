// Sealing to the post-quantum recovery keys inside the Workers runtime
// (OPS-0010, D-437), with keys from age-encryption itself.
import { generateHybridIdentity, generateX25519Identity, identityToRecipient } from "age-encryption";
import { describe, expect, it } from "vitest";
import { BackupError, open, parseSettings, seal } from "../src/index.ts";
import { FIXED_KEY, FIXED_PART, FIXED_TEXT } from "./fixtures/standard-tool.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const entry = async (id: string, identity: string) => ({ id, recipient: await identityToRecipient(identity) });

describe("Security: given a recovery key's public half of the older kind", () => {
  it("then alone or beside a new one the settings are refused and nothing is sealed to it", async () => {
    const hybrid = await entry("owner-1", await generateHybridIdentity());
    const older = await entry("github-1", await generateX25519Identity());
    for (const recipients of [[older], [hybrid, older], [older, hybrid], [older, older]]) {
      const read = () => parseSettings(JSON.stringify({ commit: "abc1234", recipients, resources: {} }));
      expect(read).toThrow(BackupError);
      expect(read).toThrow(/^the backup settings can't be read$/);
      const e = await seal(new TextEncoder().encode("a part"), recipients).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(BackupError);
      expect((e as Error).message).not.toContain("age1");
    }
  });
});

describe("Given two post-quantum recovery keys", () => {
  it("then a part sealed to both opens with either key alone and with no other, and its header names nothing else", async () => {
    const owner = await generateHybridIdentity(), github = await generateHybridIdentity();
    const recipients = [await entry("owner-1", owner), await entry("github-1", github)];
    expect(parseSettings(JSON.stringify({ commit: "abc1234", recipients, resources: {} })).recipients).toEqual(recipients);
    const sealed = await seal(new TextEncoder().encode("a part"), recipients);
    for (const k of [owner, github]) expect(text(await open(sealed, k))).toBe("a part");
    await expect(open(sealed, await generateHybridIdentity())).rejects.toBeInstanceOf(BackupError);
    const header = new TextDecoder("latin1").decode(sealed).split("\n---")[0] ?? "";
    expect([...header.matchAll(/^-> (\S+)/gm)].map((m) => m[1])).toEqual(["mlkem768x25519", "mlkem768x25519"]);
  });

  it("then a part sealed once by the standard age tool still opens", async () => {
    expect(text(await open(FIXED_PART, FIXED_KEY))).toBe(FIXED_TEXT);
  });
});
