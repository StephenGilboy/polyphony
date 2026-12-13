// TON-0007 PR 3: the Owner publishes, rolls back and withdraws through
// Tonic, which signs with its own key (D-351), over a real service binding
// (or handleCall with a chosen env) and real local KV. Before signing,
// Tonic checks the bytes it is about to sign again: their SHA-256 is the
// version, and the parser and both nets accept them.
import { TEST_KEY } from "@polyphony/testkit/claims";
import { type ProfileVersion, historyText, parsePointer } from "@polyphony/tonic";
import { beforeEach, describe, expect, it } from "vitest";
import { PUBLISH_KEY } from "./fixtures/config.ts";
import {
  KV,
  canonical,
  call,
  docVariant,
  freshKey,
  motif,
  body,
  ownerCall,
  ownerClaims,
  pointerFor,
  publish,
  putVersion,
  recordingKv,
  reset,
  ownerDoc,
  sampleDoc,
  servedVersion,
  signedClaims,
  tonicWith,
  versionOf,
} from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

type Done = { done: true; action: string; version: string; replaces: string | null; pruned: string[] };
type Refused = { done: false; refusal: string; detail: string };

function answer(r: Awaited<ReturnType<typeof ownerCall>>): Done | Refused {
  if (r.kind !== "ok") throw new Error(JSON.stringify(r));
  return JSON.parse(r.content[0]?.text ?? "") as Done | Refused;
}

/** The sample with one highlight reworded. */
function changedDoc(): Record<string, unknown> {
  const d = ownerDoc();
  const role = (d["roles"] as Record<string, unknown>[])[0] as Record<string, unknown>;
  (role["highlights"] as Record<string, unknown>[])[0] = { ...(role["highlights"] as Record<string, unknown>[])[0], text: "Moved the nightly batch job to a durable event queue" };
  return d;
}

async function drafted(doc: unknown): Promise<string> {
  const r = await ownerCall(motif, "tonic.draft_profile", { document: doc });
  if (r.kind !== "ok") throw new Error(JSON.stringify(r));
  return (JSON.parse(r.content[0]?.text ?? "") as { version: string }).version;
}

async function keys(): Promise<string[]> {
  return (await KV.list()).keys.map((k) => k.name).sort();
}

describe("given a draft and nothing published, when the Owner publishes the draft's version", () => {
  it("then Tonic signs the version and the pointer with its own key, clears the draft, records the history, and tonic:read Tools serve it", async () => {
    const version = await drafted(ownerDoc());
    expect(answer(await ownerCall(motif, "tonic.publish_profile", { version, replaces: null }))).toEqual({ done: true, action: "published", version, replaces: null, pruned: [] });
    const pointer = parsePointer(await KV.get("profile/current", "text"));
    if (!pointer.ok) throw new Error("pointer");
    expect(pointer.value).toMatchObject({ environment: "staging", version, kid: PUBLISH_KEY.kid });
    expect(await keys()).toEqual(["profile/current", "profile/history", `profile/version/${version}`]);
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(version);
  });

  it("then publishing the current version again writes nothing", async () => {
    const version = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version, replaces: null });
    const { kv, writes } = recordingKv();
    const again = answer(JSON.parse(await tonicWith({ PROFILE: kv }).call(await ownerClaims(), "tonic.publish_profile", JSON.stringify({ version, replaces: version }))));
    expect(again).toMatchObject({ done: true, action: "unchanged", version });
    expect(writes).toEqual([]);
  });
});

describe("tonic.rollback_profile and tonic.profile_versions", () => {
  it("given two published versions, when the Owner rolls back to the first, then it is current again and the list shows both, newest first, the first marked current", async () => {
    const first = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: first, replaces: null });
    const second = await drafted(changedDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: second, replaces: first });
    expect(answer(await ownerCall(motif, "tonic.rollback_profile", { version: first, replaces: second }))).toMatchObject({ done: true, action: "rolled_back", version: first, replaces: second });
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(first);
    const listed = body<{ versions: { version: string; current: boolean }[] }>(await ownerCall(motif, "tonic.profile_versions"));
    expect(listed.versions.map((v) => [v.version, v.current])).toEqual([
      [first, true],
      [second, false],
    ]);
  });

  it("security: given TON-0001's synthetic test document stored and signed with Tonic's own key, when the Owner rolls back to it on staging, then it refuses and writes nothing", async () => {
    const current = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: current, replaces: null });
    const fixture = await putVersion(canonical(sampleDoc()));
    const { kv, writes } = recordingKv();
    const r = answer(JSON.parse(await tonicWith({ PROFILE: kv }).call(await ownerClaims(), "tonic.rollback_profile", JSON.stringify({ version: fixture, replaces: current }))));
    expect(r).toMatchObject({ done: false, refusal: "target-unverified" });
    expect(JSON.stringify(r)).toContain("synthetic-document");
    expect(writes).toEqual([]);
  });

  it("security: given a stored version signed by a key not in Tonic's set, when the Owner rolls back to it, then it refuses and writes nothing", async () => {
    const current = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: current, replaces: null });
    const stranger = await putVersion(canonical(changedDoc()), { key: await freshKey("tonic-profile-57a2a6e1") });
    const { kv, writes } = recordingKv();
    const r = answer(JSON.parse(await tonicWith({ PROFILE: kv }).call(await ownerClaims(), "tonic.rollback_profile", JSON.stringify({ version: stranger, replaces: current }))));
    expect(r).toMatchObject({ done: false, refusal: "target-unverified" });
    expect(writes).toEqual([]);
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(current);
  });
});

describe("tonic.withdraw_version", () => {
  it("deletes a stored version at once, and refuses the current one", async () => {
    const first = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: first, replaces: null });
    const second = await drafted(changedDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: second, replaces: first });
    expect(answer(await ownerCall(motif, "tonic.withdraw_version", { version: second }))).toMatchObject({ done: false, refusal: "is-current" });
    expect(answer(await ownerCall(motif, "tonic.withdraw_version", { version: first }))).toMatchObject({ done: true, action: "withdrawn", version: first });
    expect(await KV.get(`profile/version/${first}`, "text")).toBeNull();
  });
});

describe("security: given a publish whose expected current version is no longer current", () => {
  it("when called, then it refuses as current-moved and writes nothing", async () => {
    const first = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: first, replaces: null });
    const next = await drafted(changedDoc());
    const { kv, writes } = recordingKv();
    const r = answer(JSON.parse(await tonicWith({ PROFILE: kv }).call(await ownerClaims(), "tonic.publish_profile", JSON.stringify({ version: next, replaces: null }))));
    expect(r).toMatchObject({ done: false, refusal: "current-moved" });
    expect(writes).toEqual([]);
  });
});

describe("security: given a draft planted straight into KV", () => {
  it("when its bytes' SHA-256 isn't the version asked for, then Tonic refuses and signs nothing", async () => {
    await drafted(ownerDoc());
    const other = await versionOf(canonical(changedDoc()));
    const r = answer(await ownerCall(motif, "tonic.publish_profile", { version: other, replaces: null }));
    expect(r).toMatchObject({ done: false, refusal: "not-stored" });
    expect(await KV.get("profile/current", "text")).toBeNull();
  });

  it("when it holds a token shape the nets refuse, even under its own hash, then Tonic refuses and signs nothing", async () => {
    const doc = ownerDoc();
    (doc["person"] as Record<string, unknown>)["region"] = `near ${["gh", "p_", "aB3dE6gH9k".repeat(4)].join("")}`;
    const bytes = canonical(doc);
    await KV.put("profile/draft", bytes);
    const r = answer(await ownerCall(motif, "tonic.publish_profile", { version: await versionOf(bytes), replaces: null }));
    expect(r).toMatchObject({ done: false, refusal: "draft-refused" });
    expect(await keys()).toEqual(["profile/draft"]);
  });

  it("when it isn't a Profile document at all, then Tonic refuses and signs nothing", async () => {
    const bytes = new TextEncoder().encode('{"planted":true}');
    await KV.put("profile/draft", bytes);
    const r = answer(await ownerCall(motif, "tonic.publish_profile", { version: await versionOf(bytes), replaces: null }));
    expect(r).toMatchObject({ done: false, refusal: "draft-refused" });
    expect(await keys()).toEqual(["profile/draft"]);
  });
});

describe("security: given a forged version or pointer written straight into KV", () => {
  it("when Tonic reads it, then its signature fails and Tonic answers Unavailable", async () => {
    const forger = await freshKey(PUBLISH_KEY.kid);
    await publish(ownerDoc(), { key: forger });
    expect((await call(motif, "tonic.profile")).kind).toBe("err");
  });
});

describe("security: given a Public Grant", () => {
  it("when it calls a publishing Tool, then Tonic answers not found and writes nothing", async () => {
    const version = await drafted(ownerDoc());
    const { kv, writes } = recordingKv();
    const t = tonicWith({ PROFILE: kv });
    for (const [tool, args] of [
      ["tonic.publish_profile", { version, replaces: null }],
      ["tonic.rollback_profile", { version, replaces: null }],
      ["tonic.withdraw_version", { version }],
    ] as const) {
      expect(JSON.parse(await t.call(await signedClaims(), tool, JSON.stringify(args))), tool).toMatchObject({ kind: "err", code: "not_found" });
    }
    expect(writes).toEqual([]);
  });
});

describe("given a signing key whose kid doesn't name its own public half in Tonic's set", () => {
  it("then publish refuses as misconfigured and writes nothing, and the read Tools still serve", async () => {
    const current = await publish(ownerDoc());
    // Another pair's private key under the publish key's kid.
    const badKey = JSON.stringify({ ...TEST_KEY.jwk, kid: PUBLISH_KEY.kid });
    const { kv, writes } = recordingKv();
    const t = tonicWith({ PROFILE: kv, TONIC_SIGNING_KEY: badKey });
    const version = await versionOf(canonical(ownerDoc()));
    expect(JSON.parse(await t.call(await ownerClaims(), "tonic.publish_profile", JSON.stringify({ version, replaces: current })))).toEqual(REFUSED);
    expect(writes).toEqual([]);
    expect(servedVersion(JSON.parse(await t.call(await signedClaims(), "tonic.profile", "{}")))).toBe(current);
  });
});

describe("pruning on publish", () => {
  it("deletes a version that stopped being current at least 90 days ago, and keeps the others", async () => {
    const old = await putVersion(canonical(docVariant(1)));
    const recent = await putVersion(canonical(docVariant(2)));
    const current = await publish(docVariant(3));
    const long = new Date(Date.now() - 91 * 86_400_000).toISOString();
    const lately = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await KV.put(
      "profile/history",
      historyText([
        { version: old, from: long, until: long },
        { version: recent, from: lately, until: lately },
        { version: current, from: lately, until: null },
      ]),
    );
    const next = await drafted(changedDoc());
    const r = answer(await ownerCall(motif, "tonic.publish_profile", { version: next, replaces: current }));
    expect(r).toMatchObject({ done: true, action: "published", pruned: [old] });
    expect(await KV.get(`profile/version/${old}`, "text")).toBeNull();
    expect(await KV.get(`profile/version/${recent}`, "text")).not.toBeNull();
  });
});

describe("withdraw prunes too", () => {
  it("given a version due for pruning, when the Owner withdraws another, then the answer lists the pruned one and it is gone", async () => {
    const old = await putVersion(canonical(docVariant(1)));
    const other = await putVersion(canonical(docVariant(2)));
    const current = await publish(docVariant(3));
    const long = new Date(Date.now() - 91 * 86_400_000).toISOString();
    const lately = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await KV.put(
      "profile/history",
      historyText([
        { version: old, from: long, until: long },
        { version: other, from: lately, until: lately },
        { version: current, from: lately, until: null },
      ]),
    );
    const r = answer(await ownerCall(motif, "tonic.withdraw_version", { version: other }));
    expect(r).toMatchObject({ done: true, action: "withdrawn", version: other, pruned: [old] });
    expect(await KV.get(`profile/version/${old}`, "text")).toBeNull();
    expect(await KV.get(`profile/version/${current}`, "text")).not.toBeNull();
  });
});

describe("security: given the pointer moves between Tonic's first read and its write", () => {
  it("when publishing, then Tonic reads it again before moving it, refuses as current-moved, and never writes the pointer", async () => {
    const first = await drafted(ownerDoc());
    await ownerCall(motif, "tonic.publish_profile", { version: first, replaces: null });
    const next = await drafted(changedDoc());
    const raced = await pointerFor(next as ProfileVersion);
    // A KV whose second read of profile/current sees another writer's pointer.
    let reads = 0;
    const pointerWrites: string[] = [];
    const kv = {
      ...KV,
      get: async (key: string, type: "text" | "arrayBuffer") => {
        if (key === "profile/current" && ++reads === 2) await KV.put("profile/current", raced);
        return KV.get(key, type as "text");
      },
      getWithMetadata: (key: string, type: "arrayBuffer") => KV.getWithMetadata(key, type),
      put: (key: string, value: string | ArrayBuffer | Uint8Array, o?: { metadata?: unknown }) => {
        if (key === "profile/current") pointerWrites.push(key);
        return KV.put(key, value, o);
      },
      delete: (key: string) => KV.delete(key),
      list: (o?: { prefix?: string; cursor?: string }) => KV.list(o),
    };
    const r = answer(JSON.parse(await tonicWith({ PROFILE: kv }).call(await ownerClaims(), "tonic.publish_profile", JSON.stringify({ version: next, replaces: first }))));
    expect(r).toMatchObject({ done: false, refusal: "current-moved" });
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(pointerWrites).toEqual([]);
    expect(await KV.get("profile/current", "text")).toBe(raced);
  });
});
