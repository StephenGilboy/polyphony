// TON-0002 acceptance: Tonic answers Cadence's Tool calls from the current
// signed Profile version in its KV, over a real service binding (or
// handleCall with a chosen env where a test needs its own store), with real
// local KV.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { MAX_DOCUMENT_BYTES, type ProfileVersion, answer, parseArgs, parseProfileDocument, searchIndex, tonicManifest } from "@polyphony/tonic";
import { beforeEach, describe, expect, it } from "vitest";
import { FRAME, FRAME_MARKER } from "./fixtures/config.ts";
import {
  KV,
  TOOLS,
  UNAVAILABLE,
  body,
  call,
  callLogged,
  canonical,
  docVariant,
  motif,
  publish,
  putPointer,
  putVersion,
  recordingKv,
  largestDoc,
  reset,
  sampleDoc,
  searchDoc,
  servedVersion,
  signedClaims,
  tonicWith,
  versionOf,
} from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

describe("manifest", () => {
  it("returns Tonic's ToolManifest, the same one TON-0001's domain builds", async () => {
    expect(JSON.parse(await motif.manifest())).toEqual(tonicManifest(CONTRACT_VERSION));
  });
});

describe("given a current signed Profile version in Tonic's KV", () => {
  it("when tonic.work_history is called with valid claims for tonic and tonic:read, then the answer comes from that version", async () => {
    const doc = sampleDoc();
    const version = await publish(doc);
    const r = await call(motif, "tonic.work_history", {});
    const parsed = parseProfileDocument(JSON.stringify(doc));
    if (!parsed.ok) throw new Error("fixture rejected");
    const args = parseArgs("tonic.work_history", {});
    if (!args.ok) throw new Error("args refused");
    const frame = { ...FRAME } as Parameters<typeof answer>[3];
    expect(r).toEqual(answer(args.value, parsed.document, version, frame, searchIndex(parsed.document)));
    expect(servedVersion(r)).toBe(version);
    expect(body<{ about: string }>(r).about).toContain(FRAME_MARKER);
  });

  it("every Tool answers from that version", async () => {
    const version = await publish(sampleDoc());
    for (const tool of TOOLS) {
      const r = await call(motif, tool);
      expect(r.kind, tool).toBe("ok");
      expect(servedVersion(r), tool).toBe(version);
    }
  });
});

describe("given the current pointer moves to another signed version", () => {
  it("when the next call arrives (after KV has propagated it; Tonic keeps no pointer cache), then the answer comes from the new version without a deploy", async () => {
    const first = await publish(docVariant(1));
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(first);
    const second = await publish(docVariant(2));
    expect(second).not.toBe(first);
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(second);
  });
});

describe("given no current pointer, or a pointer to a missing version", () => {
  it("then the result is Unavailable and one log line says no-pointer", async () => {
    const { result, line } = await callLogged(tonicWith(), "tonic.profile");
    expect(result).toEqual(UNAVAILABLE);
    expect(line).toMatchObject({ outcome: "unavailable", reason: "no-pointer" });
  });

  it("then the result is Unavailable and one log line says missing-version", async () => {
    const version = await versionOf(canonical(docVariant(3)));
    await putPointer(version);
    const { result, line } = await callLogged(tonicWith(), "tonic.profile");
    expect(result).toEqual(UNAVAILABLE);
    expect(line).toMatchObject({ outcome: "unavailable", reason: "missing-version", profile_version: version });
  });
});

describe("given a stored document that fails TON-0001's parser", () => {
  it("then the result is Unavailable, it is never served, and the log names the version and rule but no content", async () => {
    const doc = sampleDoc();
    const secret = "reach-me@private.example.com";
    (doc["person"] as Record<string, unknown>)["region"] = `Write to ${secret}`;
    // Signed with the publish key and stored under its own hash, so only the parser stands in the way.
    const bytes = new TextEncoder().encode(JSON.stringify(doc));
    const version = await putVersion(bytes);
    await putPointer(version);
    const { result, line, raw } = await callLogged(tonicWith(), "tonic.profile");
    expect(result).toEqual(UNAVAILABLE);
    expect(line["profile_version"]).toBe(version);
    expect(String(line["reason"])).toMatch(/^parse:person\.region:/);
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain("Write to");
    expect(raw).not.toContain("private.example");
  });

  it("a document the parser accepts but whose stored bytes aren't its canonical form is not served either", async () => {
    const pretty = new TextEncoder().encode(JSON.stringify(sampleDoc(), null, 2));
    const version = await putVersion(pretty);
    await putPointer(version);
    const { result, line } = await callLogged(tonicWith(), "tonic.profile");
    expect(result).toEqual(UNAVAILABLE);
    expect(line).toMatchObject({ reason: "parse::not_canonical", profile_version: version });
  });
});

describe("a verified, parsed document is cached per isolate by ProfileVersion", () => {
  it("so repeated calls neither re-verify nor re-parse", async () => {
    await publish(docVariant(4));
    let verifies = 0;
    let parses = 0;
    const m = tonicWith(
      {},
      {
        verify: async (key, sig, data) => {
          verifies++;
          return crypto.subtle.verify("Ed25519", key, sig, data);
        },
        parse: (text) => {
          parses++;
          return parseProfileDocument(text);
        },
      },
    );
    expect((await call(m, "tonic.profile")).kind).toBe("ok");
    expect([verifies, parses]).toEqual([2, 1]);
    for (const tool of TOOLS) expect((await call(m, tool)).kind).toBe("ok");
    expect([verifies, parses]).toEqual([2, 1]);
  });

  it("each isolate (env object) has its own cache: a second one verifies and parses for itself", async () => {
    await publish(docVariant(5));
    const counts = [0, 0];
    const counted = (i: number) => ({
      parse: (text: string) => {
        counts[i] = (counts[i] ?? 0) + 1;
        return parseProfileDocument(text);
      },
    });
    await call(tonicWith({}, counted(0)), "tonic.profile");
    await call(tonicWith({}, counted(1)), "tonic.profile");
    expect(counts).toEqual([1, 1]);
  });

  it("keeps the newest two versions, so moving back to the previous one doesn't re-parse", async () => {
    let parses = 0;
    const m = tonicWith({}, { parse: (t) => (parses++, parseProfileDocument(t)) });
    const a = await publish(docVariant(6));
    await call(m, "tonic.profile");
    const b = await publish(docVariant(7));
    await call(m, "tonic.profile");
    await putPointer(a);
    expect(servedVersion(await call(m, "tonic.profile"))).toBe(a);
    expect(parses).toBe(2);
    await putPointer(b);
    expect(servedVersion(await call(m, "tonic.profile"))).toBe(b);
    expect(parses).toBe(2);
  });
});

describe("each environment's own publish verifying keys, read from env", () => {
  // TON-0005 PR 3: staging binds Tonic before TON-0007 gives it a publish key,
  // so no key set means nothing can have been published: Unavailable, the
  // answer for no Profile, after the claims and the Scope (never before).
  it("until they are set, a call with good claims answers Unavailable, reads no KV, and the log says no-publish-keys", async () => {
    await publish(sampleDoc());
    for (const tool of TOOLS) {
      const { kv, reads } = recordingKv();
      const { result, line } = await callLogged(tonicWith({ PUBLISH_VERIFYING_KEYS: undefined, PROFILE: kv }), tool);
      expect(result).toEqual(UNAVAILABLE);
      expect(line["outcome"]).toBe("unavailable");
      expect(line["reason"]).toBe("config:no-publish-keys");
      expect(reads).toEqual([]);
    }
  });

  it("security: until they are set, claims without tonic:read, or no claims, are still refused", async () => {
    const none = tonicWith({ PUBLISH_VERIFYING_KEYS: undefined });
    for (const signed of ["", "a.b.c", await signedClaims({ scopes: ["tonic:write"] })]) {
      expect(JSON.parse(await none.call(signed, "tonic.profile", "{}"))).toEqual(REFUSED);
    }
  });

  it("security: an empty or malformed set is still refused as misconfigured, never read as none", async () => {
    await publish(sampleDoc());
    for (const [set, reason] of [["", "config:publish-keys:missing-keys"], ["{not-json", "config:publish-keys:malformed-keys"]] as const) {
      const { result, line } = await callLogged(tonicWith({ PUBLISH_VERIFYING_KEYS: set }), "tonic.profile");
      expect(result).toEqual(REFUSED);
      expect(line["reason"]).toBe(reason);
    }
  });

  it("a KV namespace with nothing in it answers Unavailable, never anything else", async () => {
    expect(await KV.get("profile/current", "text")).toBeNull();
    for (const tool of TOOLS) expect(await call(tonicWith(), tool)).toEqual(UNAVAILABLE);
  });
});

describe("given TONIC_FRAME missing or refused by parseFrame", () => {
  it.each<[string, unknown, string]>([
    ["missing", undefined, "config:missing-frame"],
    ["not JSON", "owner=Robin", "config:malformed-frame"],
    ["with an extra member", JSON.stringify({ ...FRAME, licence: "x" }), "config:malformed-frame"],
    ["with a source that isn't https", JSON.stringify({ ...FRAME, source: "http://forge.example.org/robin" }), "config:frame:source:"],
    ["with an owner that isn't text", JSON.stringify({ ...FRAME, owner: 7 }), "config:frame:owner:wrong_type"],
    ["with markup in about", JSON.stringify({ ...FRAME, about: "<b>Tonic-frame-value</b>" }), "config:frame:about:"],
  ])("%s: then every Tool is refused and the log names the field and rule, never the value", async (_what, frame, reason) => {
    await publish(sampleDoc());
    for (const tool of TOOLS) {
      const { result, line, raw } = await callLogged(tonicWith({ TONIC_FRAME: frame }), tool);
      expect(result).toEqual(REFUSED);
      expect(String(line["reason"]).startsWith(reason)).toBe(true);
      expect(raw).not.toContain("Tonic-frame-value");
      expect(raw).not.toContain("forge.example.org");
    }
  });
});

describe("the version served is the one the answer names", () => {
  it("whichever document is current, the answer's version is its SHA-256", async () => {
    const doc = docVariant(8);
    const version: ProfileVersion = await publish(doc);
    expect(servedVersion(await call(motif, "tonic.contact"))).toBe(version);
  });
});

describe("tonic.search through Tonic (TON-0004)", () => {
  const frame = { ...FRAME } as Parameters<typeof answer>[3];

  it("given the search sample as the current signed version, when tonic.search is asked for Elixir, then the four items come from that version, as the domain answers them", async () => {
    const doc = searchDoc();
    const version = await publish(doc);
    const r = await call(motif, "tonic.search", { query: "Elixir" });
    const parsed = parseProfileDocument(JSON.stringify(doc));
    if (!parsed.ok) throw new Error("fixture rejected");
    const args = parseArgs("tonic.search", { query: "Elixir" });
    if (!args.ok) throw new Error("args refused");
    expect(r).toEqual(answer(args.value, parsed.document, version, frame, searchIndex(parsed.document)));
    expect(body<{ results: unknown[] }>(r).results).toHaveLength(4);
    expect(servedVersion(r)).toBe(version);
  });

  it("a query that matches nothing answers an empty list, not an error", async () => {
    await publish(searchDoc());
    expect(body<{ results: unknown[] }>(await call(motif, "tonic.search", { query: "Haskell" })).results).toEqual([]);
  });

  it("answers from the index the store built for the version, never one of its own", async () => {
    await publish(searchDoc());
    const other = parseProfileDocument(JSON.stringify(sampleDoc()));
    if (!other.ok) throw new Error("fixture rejected");
    const m = tonicWith({}, { index: () => searchIndex(other.document) });
    // The search sample has no Rust; the synthetic sample the hook indexed does.
    expect(body<{ results: unknown[] }>(await call(m, "tonic.search", { query: "Rust" })).results.length).toBeGreaterThan(0);
    expect(body<{ results: unknown[] }>(await call(motif, "tonic.search", { query: "Rust" })).results).toEqual([]);
  });

  it("the index is built once per version per env object, and once more when the pointer moves", async () => {
    let builds = 0;
    const m = tonicWith({}, { index: (d) => (builds++, searchIndex(d)) });
    await publish(docVariant(60));
    for (let i = 0; i < 5; i++) expect((await call(m, "tonic.search", { query: "Rust" })).kind).toBe("ok");
    for (const tool of TOOLS) expect((await call(m, tool)).kind).toBe("ok");
    expect(builds).toBe(1);
    await publish(docVariant(61));
    expect((await call(m, "tonic.search", { query: "Rust" })).kind).toBe("ok");
    expect(builds).toBe(2);
  });

  it("the largest-document helper is close to the document limit", () => {
    const size = canonical(largestDoc()).length;
    expect(size).toBeLessThanOrEqual(MAX_DOCUMENT_BYTES);
    expect(size).toBeGreaterThan(MAX_DOCUMENT_BYTES * 0.9);
  });
});
