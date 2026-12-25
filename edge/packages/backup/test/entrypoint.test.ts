import { beforeEach, describe, expect, it } from "vitest";
import { type NextFile, copyReader, describeCopies, parseSettings, parseSigner, parseVerifiers, setIdAt, signIndex, verifyIndex } from "../src/index.ts";
import { KV, TINY, clear, fermata, indexOf, makeKeys, openPart } from "./fixtures/world.ts";

beforeEach(clear);

/** What the deploy gives a Worker, and what whoever judges its copies holds. */
async function deployed() {
  const keys = await makeKeys("tiny");
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const { x, d } = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const settings = { commit: "abc1234", recipients: keys.request.recipients, resources: { KV: "kv-id-1" } };
  const signingKey = { kty: "OKP", crv: "Ed25519", kid: "backup-1", x, d };
  return {
    keys, settings, signingKey,
    env: { KV, TINY_KEY: "a-generated-key", POLYPHONY_ENVIRONMENT: "production", BACKUP_SETTINGS: JSON.stringify(settings), BACKUP_SIGNING_KEY: JSON.stringify(signingKey) } as Record<string, unknown>,
    verifying: { current: [{ component: "tiny", kid: "backup-1", x }], accepted: [{ component: "fermata", kid: "backup-0", x }] },
  };
}
const thisSet = () => setIdAt(Math.floor(Date.now() / 1000));

describe("Given a Worker asked for its copy", () => {
  it("then each call hands over one file, the signed index last, and then says it is done", async () => {
    const { env, keys, verifying } = await deployed();
    await KV.put("note:1", "a private note");
    const set = thisSet();
    const next = copyReader(TINY, env, set);
    const files = new Map<string, Uint8Array>();
    let last: NextFile;
    for (last = await next(); "file" in last; last = await next()) files.set(last.file.path, last.file.bytes);
    expect(last).toEqual({ done: true });
    expect(await next()).toEqual({ done: true });
    expect([...files.keys()]).toEqual(["0-notes.age", "1-words.age", "2-secrets.age", "index.json"].map((f) => `sets/${set}/tiny/${f}`));
    const [verifier] = await parseVerifiers(JSON.stringify(verifying));
    if (verifier === undefined) throw new Error("no verifier");
    const index = await indexOf(files, { ...keys, verifier }, "tiny", set);
    expect(index).toMatchObject({ commit: "abc1234", sealedTo: ["owner-1", "github-1"], tooLarge: [] });
    expect(index.parts.map((p) => p.resource)).toEqual(["kv-id-1", "kv-id-1", ""]);
    expect(await openPart(files, index, "notes", keys.owner)).toMatchObject({ entries: [{ key: "note:1", value: "a private note" }] });
  });

  it("when anything is missing or wrong, then it answers with why, hands over no index, and has nothing more to give", async () => {
    const { env, settings } = await deployed();
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ BACKUP_SETTINGS: undefined }, /^the backup settings can't be read$/],
      [{ BACKUP_SIGNING_KEY: undefined }, /^the backup signing key can't be read$/],
      [{ BACKUP_SETTINGS: JSON.stringify({ ...settings, resources: {} }) }, /^notes: its identity is not set$/],
      [{ KV: undefined }, /^KV is not bound$/],
    ];
    for (const [over, why] of cases) {
      const next = copyReader(TINY, { ...env, ...over }, thisSet());
      expect(await next()).toEqual({ failed: expect.stringMatching(why) as string });
      expect(await next()).toEqual({ done: true });
    }
    expect(await copyReader(TINY, env, "20200101T000000Z")()).toEqual({ failed: "the set isn't for now" });
  });

  it("security: when something unexpected goes wrong, then its words don't cross", async () => {
    const { env } = await deployed();
    const next = copyReader(TINY, new Proxy(env, { get: (t, k) => { if (k === "KV") throw new Error("someone@example.com"); return t[k as string]; } }), thisSet());
    expect(JSON.stringify(await next())).not.toContain("example.com");
  });
});

describe("Given what a Worker says about its copies", () => {
  it("then each store is named with whether it may be empty, and nothing else about it", () => {
    expect(describeCopies(TINY)).toEqual({ component: "tiny", stores: [{ store: "notes", mayBeEmpty: false }, { store: "words", mayBeEmpty: false }] });
    expect(describeCopies(fermata).stores.filter((s) => s.mayBeEmpty)).toEqual([{ store: "clients", mayBeEmpty: true }, { store: "safety", mayBeEmpty: true }]);
  });
});

describe("Security: given a key or setting that can't be read", () => {
  it("then it is refused in fixed words, which never repeat it", async () => {
    const { settings, signingKey, verifying } = await deployed();
    const x = "leaky-words";
    const [first] = verifying.current;
    const junk = [undefined, null, 7, "", x, "[]", "null", `{"${x}":1}`];
    const cases: [(t: unknown) => unknown, unknown[]][] = [
      [parseSettings, [...junk, ...[{ recipients: [] }, { recipients: [{ id: x }] }, { commit: 1 }, { resources: { KV: "" } }, { resources: [x] }].map((o) => JSON.stringify({ ...settings, ...o }))]],
      [parseSigner, [...junk, ...[{ kid: "" }, { d: x }, { x: undefined }, { d: undefined }].map((o) => JSON.stringify({ ...signingKey, ...o }))]],
      [parseVerifiers, [...junk, ...[{ accepted: undefined }, { current: [{ ...first, x }] }, { current: [{ ...first, component: "" }] }, { accepted: [x] }].map((o) => JSON.stringify({ ...verifying, ...o }))]],
    ];
    for (const [parse, bad] of cases) {
      for (const text of bad) {
        const e = await Promise.resolve().then(() => parse(text)).then(() => null, (thrown: unknown) => thrown as Error);
        expect(e?.message, String(text)).toMatch(/^the backup (settings|signing key|verifying keys) can't be read$/);
        expect(`${e?.stack} ${String(e?.cause)}`).not.toContain(x);
      }
    }
  });

  it("then a signing key can't be taken back out of the Worker's memory, and both halves fit", async () => {
    const { keys, signingKey, verifying } = await deployed();
    const signer = await parseSigner(JSON.stringify(signingKey));
    expect(signer.key.extractable).toBe(false);
    const verifiers = await parseVerifiers(JSON.stringify(verifying));
    expect(verifiers.map((v) => [v.component, v.kid])).toEqual([["tiny", "backup-1"], ["fermata", "backup-0"]]);
    const set = thisSet();
    const index = { v: 1, environment: "production", component: "tiny", set, madeAt: 1, commit: "c", sealedTo: keys.request.recipients.map((r) => r.id), startedEmpty: [], tooLarge: [], parts: [] } as const;
    await expect(verifyIndex(await signIndex(index, signer), verifiers, { environment: "production", component: "tiny", set })).resolves.toEqual(index);
  });
});
