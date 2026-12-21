// FUG-0003, in the Workers runtime: the signed Post index (Rust splits it,
// Web Crypto checks the signature, Rust accepts it), the generation floor,
// search, and the latest page's Post and Note texts, all through
// @polyphony/fugue. Every decision is Rust's; these tests check that the
// package reaches it and adds none of its own.
import {
  type IndexVerifyingKeys,
  type PostIndex,
  createIndexVerifyingKeys,
  indexAtLeast,
  latestEmpty,
  latestPage,
  latestQuery,
  noteSearchRow,
  noteSearchSync,
  postSearchText,
  publicPost,
  searchBatch,
  searchPage,
  searchSync,
  searchWords,
  verifyPostIndex,
} from "@polyphony/fugue";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/fugue_wasm.js";
import {
  FIRST_POST,
  INDEX_KEY,
  INDEX_KEYS,
  NOTE_TEXT,
  NOW,
  NO_ANSWERS,
  SECOND_POST,
  STRANGER_KEY,
  contentHash,
  indexText,
  noteEntry,
  noteRow,
  postText,
  signIndex,
  stagingIndexText,
} from "./fixtures/fugue";
import { errorOf, indexKeys, noteRows, reachable, rules, signedIndex, value, world } from "./helpers";

/** The text with the character at `at` (counted from the end when negative) swapped for another of the base64url alphabet. */
function flip(text: string, at: number): string {
  const i = at < 0 ? text.length + at : at;
  const c = text[i] === "A" ? "B" : "A";
  return text.slice(0, i) + c + text.slice(i + 1);
}

function postEntry(seq: number, slug: string, feedRevision: number): { seq: number; feed_time: number; item: { kind: "post"; slug: string; feed_revision: number; generation: number } } {
  return { seq, feed_time: 1_700_000_000 + seq, item: { kind: "post", slug, feed_revision: feedRevision, generation: 3 } };
}

// ------------------------------------------------------- the signed index

/** The committed parity vector: crates/fugue-core/tests/reading.rs signs the same index with ed25519-dalek and gets this string. */
const PARITY_INDEX = '{"environment":"staging","generation":7,"posts":[],"unpublished":[]}';
const PARITY_SIGNED =
  "fugue-post-index-v1.test-2.eyJlbnZpcm9ubWVudCI6InN0YWdpbmciLCJnZW5lcmF0aW9uIjo3LCJwb3N0cyI6W10sInVucHVibGlzaGVkIjpbXX0.yN52EUzVZWKPVFQcJZXBpDkSs7hAzWkNqQ9jXtucsPvwWXE1f_E4b4CDkykyGRwOLecvXP8prnTSHOHinQgeAA";

describe("acceptance: Web Crypto and ed25519-dalek agree on the envelope", () => {
  it("given the committed vector, then Web Crypto signs the same string and the package verifies the one ed25519-dalek made", async () => {
    expect(await signIndex(PARITY_INDEX, INDEX_KEY)).toBe(PARITY_SIGNED);
    expect(value(await verifyPostIndex(PARITY_SIGNED, await indexKeys(), "staging", 0)).index.generation).toBe(7);
  });
});

describe("security: a signed Post index is served only if its signature, kid, environment and generation all check", () => {
  it("given a flipped payload or signature byte, then bad_signature and no handle", async () => {
    const keys = await indexKeys();
    const signed = await signIndex(await stagingIndexText());
    const dot = signed.lastIndexOf(".");
    // A character in the middle of the payload, and the signature's first.
    for (const tampered of [flip(signed, dot - 20), flip(signed, dot + 1)]) {
      expect(rules(await verifyPostIndex(tampered, keys, "staging", 0))).toEqual(["bad_signature"]);
    }
  });

  it("given an index signed by another key under a configured kid, then bad_signature", async () => {
    const signed = await signIndex(await stagingIndexText(), STRANGER_KEY, INDEX_KEY.kid);
    expect(rules(await verifyPostIndex(signed, await indexKeys(), "staging", 0))).toEqual(["bad_signature"]);
  });

  it("given an index under a kid the set doesn't hold, then unknown_key, and Web Crypto is never asked", async () => {
    const signed = await signIndex(await stagingIndexText(), STRANGER_KEY);
    expect(rules(await verifyPostIndex(signed, await indexKeys(), "staging", 0))).toEqual(["unknown_key"]);
  });

  it("given an index signed for another environment, then wrong_environment", async () => {
    const signed = await signIndex(await stagingIndexText());
    expect(rules(await verifyPostIndex(signed, await indexKeys(), "production", 0))).toEqual(["wrong_environment"]);
  });

  it("given a floor above the index's generation, then index_went_back; at or below it, the index", async () => {
    const signed = await signIndex(await stagingIndexText());
    const keys = await indexKeys();
    expect(rules(await verifyPostIndex(signed, keys, "staging", 4))).toEqual(["index_went_back"]);
    expect(value(await verifyPostIndex(signed, keys, "staging", 3)).index.generation).toBe(3);
  });

  it("given a Scope claims token, or text that isn't the strict envelope, then malformed_envelope", async () => {
    const signed = await signIndex(await stagingIndexText());
    const keys = await indexKeys();
    const claims = signed.replace("fugue-post-index-v1.", "scope-claims-v1.");
    for (const bad of [claims, `${signed}=`, signed.replace(".", ".."), "", "not an index"]) {
      expect(rules(await verifyPostIndex(bad, keys, "staging", 0))).toEqual(["malformed_envelope"]);
    }
  });

  it("given a floor that isn't a whole, non-negative number, or a handle the package didn't make, then MalformedInput", async () => {
    const w = await world();
    const signed = await signIndex(await stagingIndexText());
    for (const floor of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "3" as unknown as number]) {
      expect(errorOf(await verifyPostIndex(signed, w.indexKeys, "staging", floor))).toEqual({ type: "MalformedInput" });
      expect(errorOf(indexAtLeast(w.index, floor))).toEqual({ type: "MalformedInput" });
    }
    for (const fake of [{}, { ...w.indexKeys }, Object.create(w.indexKeys) as object, new Proxy(w.indexKeys, {})]) {
      expect(errorOf(await verifyPostIndex(signed, fake as IndexVerifyingKeys, "staging", 0))).toEqual({ type: "MalformedInput" });
    }
    for (const fake of [{}, { ...w.index }, new Proxy(w.index, {})]) {
      expect(errorOf(indexAtLeast(fake as PostIndex, 0))).toEqual({ type: "MalformedInput" });
    }
  });

  it("given a cached index and a higher floor another isolate set, then indexAtLeast refuses it", async () => {
    const w = await world();
    expect(value(indexAtLeast(w.index, 0))).toBeNull();
    expect(value(indexAtLeast(w.index, 3))).toBeNull();
    expect(rules(indexAtLeast(w.index, 4))).toEqual(["index_went_back"]);
  });
});

describe("security: the index verifying keys", () => {
  it("given an empty set, a repeated kid or key, or a weak key, then the set is refused and nothing is imported", async () => {
    const good = INDEX_KEYS[0]!;
    const identity = new Uint8Array(32);
    identity[0] = 1;
    expect(rules(await createIndexVerifyingKeys([]))).toEqual(["too_few"]);
    expect(rules(await createIndexVerifyingKeys([good, { kid: good.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]))).toEqual(["duplicate_id"]);
    expect(rules(await createIndexVerifyingKeys([good, { kid: "other", publicKey: good.publicKey }]))).toEqual(["duplicate_id"]);
    expect(rules(await createIndexVerifyingKeys([{ kid: "weak", publicKey: identity }]))).toEqual(["weak_key"]);
  });

  it("given a key that isn't 32 bytes, a kid that isn't a string, or no array, then MalformedInput", async () => {
    for (const bad of [[{ kid: "k", publicKey: new Uint8Array(31) }], [{ kid: 1, publicKey: new Uint8Array(32) }], [null], "keys", undefined]) {
      expect(errorOf(await createIndexVerifyingKeys(bad as never))).toEqual({ type: "MalformedInput" });
    }
  });

  it("gives back only the kids: no key bytes, Web Crypto key or raw handle is reachable", async () => {
    const keys = await indexKeys();
    expect(keys.kids()).toEqual([INDEX_KEY.kid]);
    expect(Object.isFrozen(keys)).toBe(true);
    for (const v of reachable(keys)) {
      expect(v instanceof raw.IndexKeys || v instanceof CryptoKey || v instanceof Uint8Array).toBe(false);
      if (typeof v === "string") expect(v).not.toContain(INDEX_KEY.jwk.x);
    }
  });

  it("refuses the testkit's claim-signing issuer as a kid: a kid is the core's KeyId", async () => {
    expect(errorOf(await createIndexVerifyingKeys([{ kid: TEST_ISSUER, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }])).type).toBe("WireShape");
  });
});

// ------------------------------------------------------------------ search

describe("security: search words reach FTS5 only as quoted strings", () => {
  it("given FTS5 syntax, then one quoted string per word, with quotes doubled", () => {
    expect(value(searchWords('title:x OR "y" NEAR(z) *'))).toBe('"title:x" "OR" """y""" "NEAR(z)" "*"');
  });

  it("given no words, a control character or too many characters, then the core's refusal and no match string", () => {
    expect(rules(searchWords("   "))).toEqual(["empty"]);
    expect(rules(searchWords("a\u0000b"))).toEqual(["refused_character"]);
    expect(errorOf(searchWords("a".repeat(100_000))).type).toBe("Refused");
  });
});

describe("security: a search page shows only what is published now", () => {
  it("given a Post hit at a version the index no longer lists, then it is dropped", async () => {
    const w = await world();
    const old = await contentHash(postText("first-post", 1));
    const hits = [{ kind: "post", key: "first-post", version: old }];
    expect(value(searchPage(hits, w.index, [{ slug: "first-post", text: FIRST_POST }], [], w.config)).body.items).toEqual([]);
  });

  it("given a Post hit for a Post the newer index unpublished, then it is dropped", async () => {
    const w = await world();
    const hits = [{ kind: "post", key: "first-post", version: await contentHash(FIRST_POST) }];
    expect(value(searchPage(hits, w.newer, [], [], w.config)).body.items).toEqual([]);
  });

  it("given a Note hit whose row is unpublished, changed, or doesn't hash to its stored body_sha256, then it is dropped", async () => {
    const w = await world();
    const shown = await noteRow("n1");
    const hit = { kind: "note", key: "n1", version: shown.body_sha256 };
    expect(value(searchPage([hit], w.index, [], [shown], w.config)).body.items).toHaveLength(1);
    const unpublished = { ...shown, published: false };
    const damaged = { ...shown, body: NOTE_TEXT.replace("sweet", "sour") };
    const changed = await noteRow("n1", NOTE_TEXT.replace("sweet", "sour"));
    for (const row of [unpublished, damaged, changed]) {
      expect(value(searchPage([hit], w.index, [], [row], w.config)).body.items).toEqual([]);
    }
  });

  it("given no index, then only Note hits come back, and a Post text is MalformedInput", async () => {
    const w = await world();
    const hits = [
      { kind: "post", key: "first-post", version: await contentHash(FIRST_POST) },
      { kind: "note", key: "n1", version: await contentHash(NOTE_TEXT) },
    ];
    const page = value(searchPage(hits, undefined, [], await noteRows(1), w.config));
    expect(page.body.items.map((i) => i.kind)).toEqual(["note"]);
    expect(errorOf(searchPage(hits, undefined, [{ slug: "first-post", text: FIRST_POST }], [], w.config))).toEqual({ type: "MalformedInput" });
  });

  it("given a Post text that isn't the listed version, then the core's refusal and no page", async () => {
    const w = await world();
    const hits = [{ kind: "post", key: "first-post", version: await contentHash(FIRST_POST) }];
    expect(rules(searchPage(hits, w.index, [{ slug: "first-post", text: postText("first-post", 3) }], [], w.config))).toEqual(["hash_mismatch"]);
  });

  it("given more hits than a page, then only the page size, in rank order", async () => {
    const w = await world();
    const rows = await noteRows(1, 2, 3, 4);
    const hits = rows.map((r) => ({ kind: "note", key: r.id, version: r.body_sha256 }));
    const page = value(searchPage(hits.reverse(), w.index, [], rows, w.config));
    expect(page.body.items.map((i) => (i.kind === "note" ? i.id : ""))).toEqual(["n4", "n3", "n2"]);
    expect(value(searchBatch(w.config))).toBe(3);
  });
});

describe("security: a Note's text is indexed only if its body hashes to its stored hash", () => {
  it("given a body that doesn't hash to body_sha256, then hash_mismatch and no text", async () => {
    const w = await world();
    const row = await noteRow("n1");
    expect(value(noteSearchRow(row.body, row.body_sha256, w.config))).toContain("Short");
    expect(rules(noteSearchRow(row.body.replace("sweet", "sour"), row.body_sha256, w.config))).toEqual(["hash_mismatch"]);
  });
});

describe("acceptance: the search sync", () => {
  it("adds the index's Posts and removes rows it no longer lists, a window at a time", async () => {
    const w = await world();
    const first = value(searchSync(w.index, undefined, [], w.config));
    expect(first).toEqual({ remove: [], add: ["first-post", "second-post"], next_after: null });
    const stored = [
      { slug: "first-post", version: await contentHash(FIRST_POST) },
      { slug: "second-post", version: await contentHash(SECOND_POST) },
    ];
    expect(value(searchSync(w.newer, undefined, stored, w.config))).toMatchObject({ remove: ["first-post"], add: [] });
  });

  it("gives each Post's text from Rust, with no link URL", async () => {
    const w = await world();
    const text = value(postSearchText(w.index, "first-post", FIRST_POST));
    expect(text).toContain("What should the next post be about?");
    expect(text).not.toContain("https://");
  });

  it("indexes a published Note and removes an unpublished one", async () => {
    const w = await world();
    const row = await noteRow("n1");
    const notes = [{ id: "n1", body_sha256: row.body_sha256, published: true }, { id: "n2", body_sha256: row.body_sha256, published: false }];
    const indexed = [{ id: "n2", body_sha256: row.body_sha256 }];
    expect(value(noteSearchSync(undefined, notes, indexed, w.config))).toMatchObject({ remove: ["n2"], add: ["n1"] });
  });
});

// ------------------------------------------------------------------ latest

describe("acceptance: nothing published yet (FUG-0011)", () => {
  it("gives an empty page in the frame, with no cursor", async () => {
    const w = await world();
    const empty = value(latestEmpty(w.config));
    expect(empty.body).toEqual({ items: [] });
    expect(Object.hasOwn(empty.body, "cursor")).toBe(false);
    expect(empty).toMatchObject({ about: expect.any(String), source: expect.any(String), licence: expect.any(Object) });
  });
});

describe("acceptance: the latest page carries each item's own words", () => {
  it("gives a Post's title and summary and a Note's text, tagged by kind", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const fetched = [noteEntry(5), postEntry(4, "first-post", 2), noteEntry(3)];
    const page = value(latestPage(q.query, fetched, w.index, [{ slug: "first-post", text: FIRST_POST }], await noteRows(5, 3)));
    expect(page.body.items.map((i) => i.kind)).toEqual(["note", "post", "note"]);
    expect(page.body.items[1]).toMatchObject({ kind: "post", slug: "first-post", title: "A first post", summary: "What this site is for." });
  });

  it("given a listed Post left out, then missing_version and no page", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    expect(rules(latestPage(q.query, [postEntry(1, "first-post", 2)], w.index, [], []))).toEqual(["missing_version"]);
  });

  it("given a Post text that isn't the listed version, then the core's refusal and no page", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    expect(rules(latestPage(q.query, [postEntry(1, "first-post", 2)], w.index, [{ slug: "first-post", text: postText("first-post", 3) }], []))).toEqual([
      "hash_mismatch",
    ]);
  });

  it("given a Note row that doesn't hash to its stored body_sha256, then it is passed over, as an unpublished one is", async () => {
    const w = await world();
    const q = value(latestQuery(undefined, NOW, "staging", w.keys, w.config));
    const [n3, n2, n1] = await noteRows(3, 2, 1);
    const rows = [{ ...n3!, body: NOTE_TEXT.replace("sweet", "sour") }, { ...n2!, published: false }, n1!];
    const page = value(latestPage(q.query, [3, 2, 1].map(noteEntry), w.index, [], rows));
    expect(page.body.items.map((i) => (i.kind === "note" ? i.id : ""))).toEqual(["n1"]);
  });
});

describe("acceptance: how to answer", () => {
  it("every public Post says how to answer it, in the core's fixed words", async () => {
    const w = await world();
    const answer = value(publicPost(w.index, "first-post", FIRST_POST, NO_ANSWERS, w.config));
    expect(answer.body.how_to_answer).toMatch(/^To answer a Prompt in this Post/);
  });

  it("a verified index answers as any accepted one does", async () => {
    const index = await signedIndex(indexText("staging", 9, []));
    expect(index.index).toEqual({ environment: "staging", generation: 9, posts: [], unpublished: [] });
  });
});
