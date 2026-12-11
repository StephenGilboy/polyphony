// TON-0002: Tonic's log line, one JSON line per call, through handleCall
// with chosen envs and console.log captured. It names the request, subject,
// grant, Tool, profile version and outcome; never the claims, the arguments,
// the pointer or document text, a KV key name or a parser's sample.
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { FRAME, PUBLISH_KEY } from "./fixtures/config.ts";
import { KV, TOOLS, callLogged, docVariant, publish, putPointer, putVersion, reset, sampleDoc, signedClaims, tonicWith } from "./fixtures/world.ts";

beforeEach(reset);

const FIELDS = ["request_id", "worker", "environment", "subject", "grant_id", "motif", "tool", "profile_version", "outcome", "reason", "kid", "duration_ms"];
const AREA = "zucchini-areaish";
// Cadence's request ids are UUIDs (crypto.randomUUID), the only kind the log writes.
const REQUEST = "123e4567-e89b-42d3-a456-426614174000";
const QUERY = "marmalade-queryish quokka";

describe("the Worker logs one JSON line per call", () => {
  it("with request id, subject, grant, tool, profile version and outcome, and no claims string or profile text", async () => {
    const doc = sampleDoc();
    const version = await publish(doc);
    const pointer = (await KV.get("profile/current", "text")) ?? "";
    const raws: string[] = [];
    for (const tool of TOOLS) {
      const { line, raw, signed } = await callLogged(tonicWith(), tool, tool === "tonic.skills" ? { area: AREA } : tool === "tonic.search" ? { query: QUERY } : {}, await signedClaims({ request: REQUEST }));
      expect(Object.keys(line).sort()).toEqual([...FIELDS].sort());
      expect(line).toMatchObject({ motif: "tonic", tool, profile_version: version, outcome: "ok", reason: null, kid: null, request_id: REQUEST, grant_id: "grant-1" });
      expect(typeof line["subject"]).toBe("string");
      expect(raw).not.toContain(signed);
      raws.push(raw);
    }
    const person = doc["person"] as { name: string; region: string };
    for (const raw of raws) {
      for (const banned of [AREA, QUERY, "marmalade", "queryish", "quokka", person.region, "Robin", FRAME.about, FRAME.source, pointer, "profile/", PUBLISH_KEY.jwk.x, TEST_KEY.jwk.x, TEST_ISSUER]) {
        expect(raw).not.toContain(banned);
      }
    }
  });

  it("names only listed Tools, and no profile version before a pointer's signature passed", async () => {
    await publish(docVariant(50));
    const unknown = await callLogged(tonicWith(), "tonic.secret_tool_name");
    expect(unknown.line).toMatchObject({ tool: "unknown", outcome: "not_found", profile_version: null });
    expect(unknown.raw).not.toContain("secret_tool_name");
    await KV.put("profile/current", "{");
    const bad = await callLogged(tonicWith(), "tonic.profile");
    expect(bad.line).toMatchObject({ outcome: "unavailable", profile_version: null });
  });

  it("a refusal before the claims verified names no request, subject or grant", async () => {
    const { line } = await callLogged(tonicWith(), "tonic.profile", {}, "garbage");
    expect(line).toMatchObject({ request_id: null, subject: null, grant_id: null, outcome: "refused" });
  });

  it("each configuration problem is named, never its value", async () => {
    await publish(sampleDoc());
    const cases: [Record<string, unknown>, string][] = [
      [{ POLYPHONY_ENVIRONMENT: "dev" }, "environment"],
      [{ CADENCE_ISSUER: undefined }, "config:missing-issuer"],
      [{ CADENCE_VERIFYING_KEYS: undefined }, "config:missing-keys"],
      [{ TONIC_FRAME: undefined }, "config:missing-frame"],
      [{ PUBLISH_VERIFYING_KEYS: "{not-json" }, "config:publish-keys:malformed-keys"],
    ];
    for (const [over, reason] of cases) {
      const { line, raw } = await callLogged(tonicWith(over), "tonic.profile");
      expect(line).toMatchObject({ outcome: "refused", reason });
      expect(raw).not.toContain("not-json");
    }
  });

  it("never logs a parser's sample (FU-391), only the path and rule", async () => {
    const doc = sampleDoc();
    (doc["person"] as Record<string, unknown>)["region"] = "Call +44 20 7946 0958 any time";
    const version = await putVersion(new TextEncoder().encode(JSON.stringify(doc)));
    await putPointer(version);
    const { line, raw } = await callLogged(tonicWith(), "tonic.profile");
    expect(String(line["reason"])).toMatch(/^parse:person\.region:[a-z_]+$/);
    expect(raw).not.toContain("7946");
    expect(raw).not.toContain("Call ");
  });

  it("given any query, when tonic.search is called, then the log line holds neither the query nor any of its words (TON-0004)", async () => {
    await publish(sampleDoc());
    const queries = [
      "pelican Rust",
      "pelican ".repeat(30).trim(),
      "pelican wombat kestrel narwhal ocelot heron ibis jackal koala lemur marten",
      "pelican\u200bwombat",
      "",
    ];
    for (const query of queries) {
      const { line, raw } = await callLogged(tonicWith(), "tonic.search", { query });
      expect(line["tool"]).toBe("tonic.search");
      for (const word of ["pelican", "wombat", "kestrel", "marten", "Rust"]) expect(raw).not.toContain(word);
    }
  });
});
