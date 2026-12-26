// What Tonic gives the shared pipeline (KIT-0002): its own id, manifest and
// keys, and one way to its Owner's Tools, each shown by what a call does.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { OTHER_TEST_KEY, TEST_KEY } from "@polyphony/testkit/claims";
import { tonicManifest } from "@polyphony/tonic";
import { beforeEach, describe, expect, it } from "vitest";
import { PUBLISH_KEY } from "./fixtures/config.ts";
import { KV, OWNER_TOOLS, TOOLS, body, callLogged, canonical, motif, ownerClaims, ownerDoc, publish, recordingKv, reset, signedFor, tonicClaims, tonicWith, versionOf } from "./fixtures/world.ts";
import { REFUSED, nowSeconds, received, sign } from "./helpers.ts";

beforeEach(reset);

describe("the manifest over the binding", () => {
  it("is Tonic's own", async () => {
    expect(JSON.parse(await motif.manifest())).toEqual(tonicManifest(CONTRACT_VERSION));
  });
});

describe("security: given a call to any of Tonic's Tools that Counterpoint doesn't accept for it", () => {
  it("then nothing in KV is read or written: the Owner's Tools and the reading ones have no other way in", async () => {
    const version = await publish(ownerDoc());
    const { kv, reads, writes } = recordingKv();
    const tonic = tonicWith({ PROFILE: kv });
    const now = nowSeconds();
    expect(OWNER_TOOLS.length).toBeGreaterThan(0);
    for (const tool of [...OWNER_TOOLS, ...TOOLS]) {
      const args = JSON.stringify(tool === "tonic.draft_profile" ? { document: ownerDoc() } : tool === "tonic.withdraw_version" ? { version } : /publish|rollback/.test(tool) ? { version, replaces: version } : {});
      const call = received(tool, args);
      const bad: [string, string][] = [
        ["no claims", ""],
        ["for another Motif", await signedFor(ownerClaims({ audience: "fugue", scopes: ["fugue:write"] }), "fugue.draft_post", args)],
        ["expired", await sign(ownerClaims({ issued_at: now - 60, expires_at: now - 30 }), call)],
        ["signed with the publish key", await sign(ownerClaims(), call, PUBLISH_KEY)],
        ["signed with another key under Cadence's id", await sign(ownerClaims(), call, OTHER_TEST_KEY, TEST_KEY.kid)],
        ["for another call", await sign(ownerClaims(), received(tool, `${args} `))],
      ];
      for (const [why, signed] of bad) expect(JSON.parse(await tonic.call(signed, tool, args)), `${tool}, ${why}`).toEqual(REFUSED);
      // Accepted claims, but not for this Tool's Scope.
      const other = OWNER_TOOLS.includes(tool) ? tonicClaims() : ownerClaims({ scopes: ["tonic:write"] });
      expect(JSON.parse(await tonic.call(await sign(other, call), tool, args)), tool).toMatchObject({ kind: "err" });
    }
    expect(reads).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe("given a signing key that isn't one of the publish pair", () => {
  it.each(["tonic.publish_profile", "tonic.rollback_profile"])("then %s is logged as refused, by the configuration's name and never its value", async (tool) => {
    const current = await publish(ownerDoc());
    const badKey = JSON.stringify({ ...TEST_KEY.jwk, kid: PUBLISH_KEY.kid });
    const args = { version: await versionOf(canonical(ownerDoc())), replaces: current };
    const { result, line, raw } = await callLogged(tonicWith({ TONIC_SIGNING_KEY: badKey }), tool, args, ownerClaims());
    expect(result).toEqual(REFUSED);
    expect(line).toMatchObject({ outcome: "refused", reason: "config:signing-key", tool });
    expect(raw).not.toContain(TEST_KEY.jwk.d);
  });
});

describe("security: given a draft that holds the private part of Tonic's own signing key", () => {
  it("then it is refused by its path, nothing is stored, and the key is in neither the answer nor the log", async () => {
    const document = ownerDoc();
    (document["person"] as Record<string, unknown>)["region"] = `near ${PUBLISH_KEY.jwk.d}`;
    const { result, line, raw } = await callLogged(tonicWith(), "tonic.draft_profile", { document }, ownerClaims());
    expect(body(result)).toEqual({ stored: false, findings: [{ path: "person.region", rule: "run-credential" }] });
    expect(line).toMatchObject({ outcome: "ok", reason: "draft:refused" });
    expect((await KV.list()).keys).toEqual([]);
    expect(JSON.stringify(result) + raw).not.toContain(PUBLISH_KEY.jwk.d);
  });
});

describe("the log line's order", () => {
  it("has the Profile version before the reason, on a refusal before the claims too", async () => {
    const { raw } = await callLogged(tonicWith(), "tonic.profile", {}, "garbage");
    expect(Object.keys(JSON.parse(raw) as object)).toEqual(["request_id", "worker", "environment", "outcome", "subject", "grant_id", "motif", "tool", "profile_version", "reason", "kid", "duration_ms"]);
  });

  it("names the draft's version on the Owner's Tools' lines", async () => {
    const document = ownerDoc();
    const version = await versionOf(canonical(document));
    for (const [tool, args] of [["tonic.draft_profile", { document }], ["tonic.show_draft", {}]] as const) {
      const { line } = await callLogged(tonicWith(), tool, args, ownerClaims());
      expect(line, tool).toMatchObject({ outcome: "ok", tool, profile_version: version });
    }
  });
});
