import { beforeEach, describe, expect, it } from "vitest";
import {
  type CopyIndex, type KeyedStore, type KvPart, type KvSource, type R2Part, type R2Source, copyComponent, BackupError, decodePart, indexSigningInput, isCopied, liveEntries, missingPart, open, parseIndex, partPath, readKv, readR2, READ_BYTES, TooLarge,
  setIdAt, signIndex, toBase64Url, verifyIndex,
} from "../src/index.ts";
import { type Keys, KV, NOW, R2, SET, TINY, clear, collect, databases, found, fugue, indexOf, makeKeys, openPart, request, tonic } from "./fixtures/world.ts";
import { currentKey, draftKey, historyKey, versionKey } from "../../tonic/src/domain/index.ts";
import { INDEX_KEY, PAGE_INDEX_KEY, pageKey, postKey } from "../../../workers/motif-fugue/src/domain/storage-keys.ts";

beforeEach(clear);

const kv = KV as unknown as KvSource;
const r2 = R2 as unknown as R2Source;
const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

async function tiny(): Promise<{ keys: Keys; files: Map<string, Uint8Array> }> {
  await KV.put("note:1", "a private note", { metadata: { kid: "k" } });
  await KV.put("word:1", "word");
  const keys = await makeKeys("tiny");
  return { keys, files: await collect(request(keys)) };
}

describe("Given a component copies itself", () => {
  it("then each store and its secrets are sealed, and a signed index comes last", async () => {
    const { keys, files } = await tiny();
    expect([...files.keys()]).toEqual([`sets/${SET}/tiny/0-notes.age`, `sets/${SET}/tiny/1-words.age`, `sets/${SET}/tiny/2-secrets.age`, `sets/${SET}/tiny/index.json`]);
    const index = await indexOf(files, keys);
    expect(index).toMatchObject({ environment: "production", component: "tiny", set: SET, madeAt: NOW, commit: "abc1234", sealedTo: ["owner-1", "github-1"], startedEmpty: [] });
    expect(index.parts.map((p) => [p.store, p.kind, p.resource, p.count])).toEqual([["notes", "kv", "kv-id-1", 1], ["words", "kv", "kv-id-1", 1], ["secrets", "secrets", "", 1]]);
    expect(missingPart(index, await found(files))).toBeNull();
  });

  it("then either recovery key alone opens every part, and no other key does", async () => {
    const { keys, files } = await tiny();
    const index = await indexOf(files, keys);
    for (const key of [keys.owner, keys.github]) {
      expect(await openPart(files, index, "notes", key)).toEqual({ v: 1, kind: "kv", store: "notes", entries: [{ key: "note:1", value: "a private note", metadata: { kid: "k" } }] });
      expect(await openPart(files, index, "secrets", key)).toMatchObject({ values: { TINY_KEY: "a-generated-key" } });
    }
    await expect(openPart(files, index, "notes", (await makeKeys("tiny")).owner)).rejects.toThrow();
  });

  it("when a store, a secret, an identity or every recovery key is missing, then it fails and no index is made", async () => {
    const { keys } = await tiny();
    const cases = [
      { env: { KV } },
      { env: { KV, TINY_KEY: "" } },
      { env: { TINY_KEY: "k" } },
      { resources: { notes: "kv-id-1" } },
      { resources: { notes: "kv-id-1", words: "" } },
      { recipients: [] },
      { env: { KV: { ...kv, list: () => Promise.reject(new Error("down")) }, TINY_KEY: "k" } },
    ];
    for (const over of cases) {
      const paths: string[] = [];
      await expect((async () => { for await (const f of copyComponent(request(keys, over))) paths.push(f.path); })()).rejects.toThrow();
      expect(paths.filter((p) => p.endsWith("index.json"))).toEqual([]);
    }
  });

  it("when the Owner chose to start a store empty, then the signed index says so", async () => {
    const { keys } = await tiny();
    expect((await indexOf(await collect(request(keys, { startedEmpty: ["notes"] })), keys)).startedEmpty).toEqual(["notes"]);
  });
});

describe("Given a store anyone can fill, that a copy may go without", () => {
  const spare = (over: Partial<KeyedStore> = {}) => ({
    ...TINY,
    stores: TINY.stores.map((s) => (s.store === "notes" ? ({ ...s, mayBeEmpty: true, spareWhenTooLarge: true, ...over } as KeyedStore) : s)),
  });
  // Too much only for `notes`, whose keys start `note:`.
  const flooded = { ...kv, list: (o: object) => kv.list(o), get: async (k: string | string[]) => (Array.isArray(k) ? new Map(k.map((n) => [n, n.startsWith("note:") ? "x".repeat(READ_BYTES) : "word"])) : null) } as unknown as KvSource;
  const env = { KV: flooded, TINY_KEY: "k" };

  it("when it is too large, then the rest is still copied, and the signed index names what isn't there", async () => {
    const { keys } = await tiny();
    const files = await collect(request(keys, { declaration: spare(), env }));
    expect([...files.keys()]).toEqual([`sets/${SET}/tiny/0-words.age`, `sets/${SET}/tiny/1-secrets.age`, `sets/${SET}/tiny/index.json`]);
    const index = await indexOf(files, keys);
    expect(index.tooLarge).toEqual(["notes"]);
    expect(missingPart(index, await found(files))).toBeNull();
    expect(await openPart(files, index, "words", keys.owner)).toMatchObject({ entries: [{ key: "word:1", value: "word" }] });
  });

  it("when any other store is too large, or this one fails in another way, then the whole copy fails", async () => {
    const { keys } = await tiny();
    await expect(collect(request(keys, { env }))).rejects.toBeInstanceOf(TooLarge);
    const down = { ...env, KV: { ...kv, list: () => Promise.reject(new Error("down")) } };
    await expect(collect(request(keys, { declaration: spare(), env: down }))).rejects.toThrow("notes: could not be read");
  });
});

describe("Security: given a store that fails with its own words", () => {
  it("then only its code leaves, never what it quotes", async () => {
    const { keys } = await tiny();
    const failing = (message: string) => ({ KV: { ...kv, list: () => Promise.reject(new Error(message)) }, TINY_KEY: "k" });
    await expect(collect(request(keys, { env: failing("KV GET failed: 429 for someone@example.com") }))).rejects.toThrow(/^notes: could not be read \(429\)$/);
    await expect(collect(request(keys, { env: failing("D1_ERROR: no such column someone@example.com") }))).rejects.toThrow(/^notes: could not be read \(D1_ERROR\)$/);
    await expect(collect(request(keys, { env: failing("someone@example.com") }))).rejects.toThrow(/^notes: could not be read$/);
  });
});

describe("Security: given someone who can read the bucket", () => {
  it("then every part is age ciphertext, and nothing they see holds a value, a stored key or a secret", async () => {
    const { keys, files } = await tiny();
    // A part's random base64 can spell "age1", so a public key is that and a run of its letters and digits.
    const publicKey = /age1[0-9a-z]{16}/;
    for (const r of keys.request.recipients) expect(r.recipient).toMatch(publicKey);
    for (const [path, bytes] of files) {
      if (path.endsWith(".age")) expect(text(bytes)).toMatch(/^age-encryption\.org\/v1\n/);
      for (const secret of ["private note", "note:1", "a-generated-key", "TINY_KEY", "AGE-SECRET"]) expect(text(bytes)).not.toContain(secret);
      expect(text(bytes)).not.toMatch(publicKey);
    }
  });
});

describe("Security: given someone who can write the bucket", () => {
  const place = { environment: "production", component: "tiny", set: SET } as const;
  const path = `sets/${SET}/tiny/index.json`;

  it("when two parts are exchanged, then the copy is refused", async () => {
    const { keys, files } = await tiny();
    const a = partPath(SET, "tiny", 0, "notes"), b = partPath(SET, "tiny", 1, "words");
    const swapped = new Map([...files, [a, files.get(b) as Uint8Array], [b, files.get(a) as Uint8Array]]);
    expect(missingPart(await indexOf(files, keys), await found(swapped))).toBe("notes was altered");
  });

  it("when a part is sealed again to the public recovery keys, then the copy is refused", async () => {
    const { keys, files } = await tiny();
    await KV.put("note:1", "planted");
    const planted = await collect(request(keys));
    const a = partPath(SET, "tiny", 0, "notes");
    expect(missingPart(await indexOf(files, keys), await found(new Map([...files, [a, planted.get(a) as Uint8Array]])))).toBe("notes was altered");
  });

  it("when the index is changed, or signed by an unknown key or another component's, then it is refused", async () => {
    const { keys, files } = await tiny();
    const bytes = files.get(path) as Uint8Array;
    const envelope = JSON.parse(text(bytes)) as { kid: string; payload: string; signature: string };
    const altered = new TextEncoder().encode(JSON.stringify({ ...envelope, payload: envelope.payload.replace('"count":1', '"count":2') }));
    await expect(verifyIndex(altered, [keys.verifier], place)).rejects.toThrow(/signature/);
    await expect(verifyIndex(bytes, [(await makeKeys("tiny")).verifier], place)).rejects.toThrow(/signature/);
    await expect(verifyIndex(bytes, [{ ...keys.verifier, component: "fermata" }], place)).rejects.toThrow(/isn't this component's/);
    await expect(verifyIndex(bytes, [], place)).rejects.toThrow(/isn't this component's/);
    for (const junk of ["", "null", "[]", "{}", '{"kid":"backup-1","payload":"{}","signature":"!"}', '{"kid":1,"payload":2,"signature":"AA"}']) {
      await expect(verifyIndex(new TextEncoder().encode(junk), [keys.verifier], place)).rejects.toThrow(/malformed|component's/);
    }
  });

  it("when a valid index is put in another environment, component or set, then it is refused", async () => {
    const { keys, files } = await tiny();
    const bytes = files.get(path) as Uint8Array;
    await expect(verifyIndex(bytes, [keys.verifier], { ...place, environment: "staging" })).rejects.toThrow(/another environment/);
    await expect(verifyIndex(bytes, [keys.verifier], { ...place, set: setIdAt(NOW + 86_400) })).rejects.toThrow(/another set/);
    const both = { ...keys.verifier, component: "fermata" };
    await expect(verifyIndex(bytes, [both], { ...place, component: "fermata" })).rejects.toThrow(/another component/);
  });

  it("when a signature covers the payload without the index's own label, then it is refused", async () => {
    const { keys, files } = await tiny();
    const { payload } = JSON.parse(text(files.get(path))) as { payload: string };
    const sign = async (input: Uint8Array) => toBase64Url(new Uint8Array(await crypto.subtle.sign("Ed25519", keys.request.signer.key, input as BufferSource)));
    const as = (signature: string) => new TextEncoder().encode(JSON.stringify({ kid: "backup-1", payload, signature }));
    await expect(verifyIndex(as(await sign(new TextEncoder().encode(payload))), [keys.verifier], place)).rejects.toThrow(/signature/);
    await expect(verifyIndex(as(await sign(indexSigningInput("backup-1", payload))), [keys.verifier], place)).resolves.toBeTruthy();
  });

  it("when a signature is the wrong length, then it is refused as any wrong one is", async () => {
    const { keys, files } = await tiny();
    const envelope = JSON.parse(text(files.get(path))) as object;
    for (const signature of ["", "AA", "A".repeat(88)]) await expect(verifyIndex(new TextEncoder().encode(JSON.stringify({ ...envelope, signature })), [keys.verifier], place)).rejects.toThrow(/^the index('s signature is wrong| is malformed)/);
  });

  it("when a signed index has a shape this doesn't know, then it is refused", async () => {
    const { keys, files } = await tiny();
    const index = await indexOf(files, keys);
    const [first] = index.parts;
    const bad: unknown[] = [
      { ...index, v: 2 }, { ...index, set: "soon" }, { ...index, parts: [{ ...first, count: -1 }] }, { ...index, parts: [{ ...first, sha256: "x" }] },
      { ...index, parts: [{ ...first, kind: "do" }] }, { ...index, parts: [first, first] }, { ...index, startedEmpty: "notes" }, { ...index, tooLarge: undefined }, { ...index, tooLarge: [1] }, { ...index, environment: "prod" },
    ];
    for (const b of bad) await expect(verifyIndex(await signIndex(b as CopyIndex, keys.request.signer), [keys.verifier], place)).rejects.toThrow(/index/);
  });

  it("when a signed index names no real set, then it is refused before anything compares it", async () => {
    const { keys, files } = await tiny();
    const index = await indexOf(files, keys);
    expect(parseIndex(JSON.stringify(index))).toEqual(index);
    expect(() => parseIndex(JSON.stringify({ ...index, set: "20261332T000000Z" }))).toThrow(/malformed/);
  });

  it("when an opened part is another store's, then it is refused", async () => {
    const { keys, files } = await tiny();
    const plain = await open(files.get(partPath(SET, "tiny", 0, "notes")) as Uint8Array, keys.owner);
    expect(() => decodePart(plain, { store: "words", kind: "kv" })).toThrow(/not the store/);
    expect(() => decodePart(plain, { store: "notes", kind: "d1" })).toThrow(/not the store/);
    expect(() => decodePart(new Uint8Array([0xff]), { store: "notes", kind: "kv" })).toThrow(/not JSON/);
  });
});

describe("Security: given a recovery key that is mistyped or cut short", () => {
  it("then nothing that was typed is in the error", async () => {
    const { keys, files } = await tiny();
    const sealed = files.get(partPath(SET, "tiny", 0, "notes")) as Uint8Array;
    const last = keys.owner.at(-1) === "Q" ? "P" : "Q";
    for (const typed of [keys.owner.slice(0, -1) + last, keys.owner.slice(0, -1), keys.owner.slice(0, 40), ` ${keys.owner}`, "", (await makeKeys("tiny")).owner]) {
      const e = await open(sealed, typed).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(BackupError);
      const said = `${(e as Error).message} ${(e as Error).stack} ${String((e as Error).cause)}`;
      expect((e as Error).cause).toBeUndefined();
      expect(said).not.toMatch(/AGE-SECRET-KEY-(PQ-)?1/i);
      if (typed.length > 20) expect(said).not.toContain(typed.trim().slice(20, 36));
    }
  });

  it("then a damaged part and a malformed public key fail the same way", async () => {
    const { keys, files } = await tiny();
    const sealed = files.get(partPath(SET, "tiny", 0, "notes")) as Uint8Array;
    await expect(open(sealed.slice(0, -1), keys.owner)).rejects.toBeInstanceOf(BackupError);
    await expect(collect(request(keys, { recipients: [{ id: "x", recipient: "age1nonsense" }] }))).rejects.toBeInstanceOf(BackupError);
  });
});

describe("Security: given a taken-over collector", () => {
  it("when it asks for a set dated next year, then the Worker refuses before reading anything", async () => {
    const { keys } = await tiny();
    let read = false;
    const env = new Proxy({}, { get: () => { read = true; return undefined; } });
    await expect(collect(request(keys, { set: setIdAt(NOW + 365 * 86_400), env }))).rejects.toThrow(/isn't for now/);
    expect(read).toBe(false);
  });
});

describe("Given a KV store", () => {
  const store: KeyedStore = { store: "k", kind: "kv", binding: "KV", prefixes: ["big:"], leftOut: { "grant:": "never" } };

  it("then every key past the first page is copied, with its metadata and expiry, and nothing outside its prefixes", async () => {
    const expiration = Math.floor(Date.now() / 1000) + 3600;
    const names = Array.from({ length: 1103 }, (_, i) => `big:${String(i).padStart(4, "0")}`);
    for (let i = 0; i < names.length; i += 100) await Promise.all(names.slice(i, i + 100).map((n) => KV.put(n, `v ${n}`)));
    await KV.put("big:0005", "with both", { metadata: { a: 1 }, expiration });
    await KV.put("grant:1", "never");
    const { part, count } = await readKv(store, kv, NOW);
    expect(count).toBe(1103);
    expect(part.entries.map((e) => e.key)).toEqual(names);
    expect(part.entries[5]).toEqual({ key: "big:0005", value: "with both", metadata: { a: 1 }, expiration });
    expect(part.entries[6]).toEqual({ key: "big:0006", value: "v big:0006" });
  });

  it("when an entry has expired since the copy, then a restore leaves it gone", () => {
    const part: KvPart = { v: 1, kind: "kv", store: "k", entries: [{ key: "stays", value: "" }, { key: "live", value: "", expiration: NOW + 61 }, { key: "gone", value: "", expiration: NOW + 60 }] };
    expect(liveEntries(part, NOW).map((e) => e.key)).toEqual(["stays", "live"]);
  });

  it("when a key of a kind nobody declared is there, then the copy fails and names only its kind", async () => {
    await KV.put("surprise:someone@example.com", "x");
    const e = await readKv(store, kv, NOW).then(() => null, (x: unknown) => x);
    expect((e as Error).message).toBe("k: undeclared key surprise:");
    await KV.delete("surprise:someone@example.com");
    await KV.put("someone@example.com", "x");
    await expect(readKv(store, kv, NOW)).rejects.toThrow("k: undeclared key of an unknown kind");
  });

  it("when a listed key can't be read, then the copy fails, unless the key has expired or is within KV's minute of it", async () => {
    const lagging = (expiration?: number) => ({ list: async () => ({ keys: [{ name: "big:x", ...(expiration === undefined ? {} : { expiration }) }], list_complete: true }), get: async () => new Map() }) as unknown as KvSource;
    await expect(readKv(store, lagging(), NOW)).rejects.toThrow(/could not be read/);
    await expect(readKv(store, lagging(NOW + 61), NOW)).rejects.toThrow(/could not be read/);
    await expect(readKv(store, lagging(NOW + 60 * 86_400), NOW)).rejects.toThrow(/could not be read/);
    for (const at of [NOW + 60, NOW, NOW - 1]) expect((await readKv(store, lagging(at), NOW)).count).toBe(0);
  });

  it("when it holds too much, in one value, in wide characters or in many tiny keys, then the copy fails", async () => {
    const holding = (value: string, n = 1) => {
      const keys = Array.from({ length: n }, (_, i) => ({ name: `big:${i}` }));
      return { list: async () => ({ keys, list_complete: true }), get: async (names: string[]) => new Map(names.map((k) => [k, value])) } as unknown as KvSource;
    };
    await expect(readKv(store, holding("x".repeat(READ_BYTES)), NOW)).rejects.toBeInstanceOf(TooLarge);
    await expect(readKv(store, holding("é".repeat(READ_BYTES / 2)), NOW)).rejects.toBeInstanceOf(TooLarge);
    await expect(readKv(store, holding("", READ_BYTES / 256), NOW)).rejects.toBeInstanceOf(TooLarge);
    expect((await readKv(store, holding("x", 100), NOW)).count).toBe(100);
  });
});

describe("Given Tonic's pointer and versions", () => {
  const store = tonic.stores[0] as KeyedStore;
  const version = "A".repeat(43);
  const pointer = JSON.stringify({ environment: "staging", version, kid: "k", signature: "A".repeat(86) });

  it("then the copy holds the pointer and the version it names", async () => {
    await KV.put("profile/current", pointer);
    await KV.put(`profile/version/${version}`, "{}", { metadata: { kid: "k", signature: "s" } });
    expect((await readKv(store, kv, NOW)).part.entries.map((e) => e.key)).toEqual(["profile/current", `profile/version/${version}`]);
  });

  it("when the list hasn't caught up with the version the pointer names, then the copy fails", async () => {
    await KV.put("profile/current", pointer);
    await KV.delete(`profile/version/${version}`);
    await expect(readKv(store, kv, NOW)).rejects.toThrow(/pointer names/);
  });

  it("when the pointer can't be read, then the copy fails", async () => {
    await KV.put("profile/current", "{}");
    await expect(readKv(store, kv, NOW)).rejects.toThrow();
  });

  it("then everything Tonic itself writes is copied: the draft and the history too", async () => {
    const written = [currentKey(), draftKey(), historyKey(), versionKey(version) as string];
    for (const k of written) await KV.put(k, k === currentKey() ? pointer : "{}");
    expect((await readKv(store, kv, NOW)).part.entries.map((e) => e.key)).toEqual(written.toSorted());
  });

  it("when the pointer moves during the copy, then the one read first is copied, and one that appears fails it", async () => {
    await KV.put("profile/current", pointer);
    await KV.put(`profile/version/${version}`, "{}");
    const moving = (before: string | null) => ({ list: (o: object) => kv.list(o), get: (k: string | string[]) => (typeof k === "string" ? Promise.resolve(before) : kv.get(k, "text")) }) as unknown as KvSource;
    const earlier = pointer.replace('"k"', '"earlier"');
    expect((await readKv(store, moving(earlier), NOW)).part.entries[0]?.value).toBe(earlier);
    await expect(readKv(store, moving(null), NOW)).rejects.toThrow(/appeared during/);
  });

  it("when nothing was ever published, then an empty copy is still a copy", async () => {
    await KV.delete("profile/current");
    await KV.delete(`profile/version/${version}`);
    expect((await readKv(store, kv, NOW)).count).toBe(0);
  });
});

describe("Given Fugue's bucket", () => {
  const store = fugue.stores[1] as KeyedStore;
  const listed = (objects: object[], truncated = false) => ({ objects, truncated, ...(truncated ? { cursor: "2" } : {}) });
  const version = "a".repeat(64);
  const signed = (list: string, versions: string[]) => `tag.kid.${toBase64Url(new TextEncoder().encode(JSON.stringify({ [list]: versions.map((v) => ({ slug: "s", version: v })) })))}.sig`;

  it("then the copy holds both indexes, every version and its metadata", async () => {
    await R2.put("index/current", signed("posts", [version]));
    await R2.put("pages/index/current", signed("pages", [version]));
    await R2.put(`posts/${version}`, "A post — ünï", { httpMetadata: { contentType: "text/plain" }, customMetadata: { a: "b" } });
    await R2.put(`pages/${version}`, "A page");
    const { part } = (await readR2(store, r2)) as { part: R2Part };
    expect(part.entries.map((e) => e.key)).toEqual(["index/current", `pages/${version}`, "pages/index/current", `posts/${version}`]);
    expect(part.entries.at(-1)).toEqual({ key: `posts/${version}`, value: "A post — ünï", http: { contentType: "text/plain" }, custom: { a: "b" } });
  });

  it("when a Post is published while the bucket is being read, then the copy's index still names only what the copy holds", async () => {
    const later = "c".repeat(64);
    const racing = {
      get: (key: string) => r2.get(key),
      list: async (o: { cursor?: string }) => {
        const page = await r2.list(o);
        await R2.put("index/current", signed("posts", [version, later]));
        return page;
      },
    };
    await R2.put("index/current", signed("posts", [version]));
    await R2.put(`posts/${version}`, "A post");
    const { part } = await readR2(store, racing);
    expect(part.entries.find((e) => e.key === "index/current")?.value).toBe(signed("posts", [version]));
  });

  it("when an index it once had is gone, by its own floor, then the copy fails, and Posts and Pages each have their own", async () => {
    const keys = await makeKeys("motif-fugue");
    const { db } = await databases(fugue);
    const secrets = Object.fromEntries(fugue.secrets.map((n) => [n, "a-generated-key"]));
    const bindings = Object.fromEntries(fugue.stores.map((s) => [s.binding, s.kind === "d1" ? db : R2]));
    const copy = () => collect(request(keys, { declaration: fugue, env: { ...bindings, ...secrets }, resources: { d1: "db-1", posts: "bucket" } }));
    const lost = /^posts lost an index it once had$/;
    await expect(copy()).resolves.toBeDefined();
    await db.prepare("UPDATE index_state SET generation = 1").run();
    await expect(copy()).rejects.toThrow(lost);
    await R2.put("pages/index/current", signed("pages", []));
    await expect(copy()).rejects.toThrow(lost);
    await R2.put("index/current", signed("posts", []));
    await R2.delete("pages/index/current");
    await expect(copy()).resolves.toBeDefined();
    await db.prepare("UPDATE page_index_state SET generation = 1").run();
    await expect(copy()).rejects.toThrow(lost);
    await R2.put("pages/index/current", signed("pages", []));
    await expect(copy()).resolves.toBeDefined();
  });

  it("when it has more than one page, then every page is copied", async () => {
    await R2.put("posts/one", "1");
    await R2.put("posts/two", "2");
    const paged = { get: (key: string) => r2.get(key), list: async (o: { cursor?: string }) => listed([{ key: o.cursor === "2" ? "posts/two" : "posts/one", size: 1 }], o.cursor !== "2") } as unknown as R2Source;
    expect((await readR2(store, paged)).part.entries.map((e) => e.key)).toEqual(["posts/one", "posts/two"]);
  });

  it("when it holds too much, then the copy fails before an object is read", async () => {
    let gets = 0;
    const huge = { get: async (key: string) => { gets += key.startsWith("posts/") ? 1 : 0; return null; }, list: async () => listed([{ key: "posts/x", size: READ_BYTES }]) } as unknown as R2Source;
    await expect(readR2(store, huge)).rejects.toThrow(/too large/);
    // Tiny files too: each is a read, and a Worker may make 10,000 of them.
    let page = 0;
    const many = { get: async (key: string) => ({ key, size: 1, arrayBuffer: async () => new ArrayBuffer(1) }), list: async () => listed(Array.from({ length: 1000 }, (_, i) => ({ key: `posts/${page}-${i}`, size: 1 })), ++page < 9) } as unknown as R2Source;
    await expect(readR2({ ...store, pointers: [] }, many)).rejects.toThrow(/too large/);
    expect(gets).toBe(0);
  });

  it("when an object of a kind nobody declared is there, then the copy fails", async () => {
    await R2.put("covers/1", "x");
    await expect(readR2(store, r2)).rejects.toThrow("posts: undeclared key covers/");
  });

  it("then everything Fugue itself writes is of a declared kind", () => {
    for (const key of [INDEX_KEY, PAGE_INDEX_KEY, postKey(version), pageKey(version)]) expect(isCopied(store, key)).toBe(true);
  });

  it("when an index can't be read, then the error doesn't quote it", async () => {
    for (const text of [`a.b.${toBase64Url(new TextEncoder().encode("private words"))}.d`, "private words", signed("other", [])]) {
      await R2.put("index/current", text);
      await expect(readR2(store, r2)).rejects.toThrow(/^a signed index can't be read$/);
    }
  });

  it("when a version an index names isn't there, then the copy fails", async () => {
    await R2.put("index/current", signed("posts", ["d".repeat(64)]));
    await expect(readR2(store, r2)).rejects.toThrow(/pointer names/);
  });

  it("when an object isn't text, or has metadata a copy would lose, then the copy fails", async () => {
    await R2.put("index/current", signed("posts", []));
    await R2.put("posts/binary", new Uint8Array([0xff, 0xfe]));
    await expect(readR2(store, r2)).rejects.toThrow(/not text/);
    await R2.put("posts/binary", "ok", { httpMetadata: { cacheExpiry: new Date(0) } });
    await expect(readR2(store, r2)).rejects.toThrow(/metadata/);
    await R2.delete("posts/binary");
  });
});
