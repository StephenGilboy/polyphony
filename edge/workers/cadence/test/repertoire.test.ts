// REP-0007 PR 3: Cadence with its MOTIF_REPERTOIRE binding to the real
// Repertoire bundle (vitest.config.ts), on local and staging only. No
// Cadence source file changes for this: the binding alone makes
// Repertoire's reading Tools reachable, and its curation Tools stay behind
// repertoire:curate, a Private Scope (D-345, B24).
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { describe, expect, it } from "vitest";
import { TEST_OWNER as REPERTOIRE_OWNER } from "../../motif-repertoire/test/fixtures/config.ts";
import { connect, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

/** Repertoire's reading Tools: each needs repertoire:read, a Public Scope. */
const READING_TOOLS = ["repertoire.read", "repertoire.search", "repertoire.themes"];

/** Repertoire's curation Tools (repertoire:curate): never listed or callable on a Public Grant. */
const CURATION_TOOLS = ["repertoire.approve", "repertoire.audience_set", "repertoire.decline", "repertoire.import", "repertoire.proposal", "repertoire.proposals", "repertoire.withdraw"];

/** The JSON-RPC message in an answer sent as JSON or as one server-sent event. */
async function rpcOf(r: Response): Promise<Record<string, unknown>> {
  const text = await r.text();
  const data = (r.headers.get("content-type") ?? "").startsWith("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("")
    : text;
  return JSON.parse(data) as Record<string, unknown>;
}

describe("given a Visitor's Grant with repertoire:read (the Public Scope)", () => {
  it("when the client lists tools, then exactly Repertoire's reading Tools are listed and no curation Tool", async () => {
    const h = await harness(freshEnv());
    const client = await connect(h, "2026-07-28", "repertoire");
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(READING_TOOLS);
    await client.close();
  });

  // Every reading Tool reads D1 (repertoire.themes since REP-0014), and Repertoire's here has
  // no tables, so the call shows the binding reaches the real Repertoire and that it fails
  // closed. What it answers from a Library is its own tests' and the nightly's to check.
  it("when repertoire.themes is called and Repertoire's storage can't answer, then the call reaches the real Repertoire through the binding, and the client gets a Tool error with nothing from it", async () => {
    const h = await harness(freshEnv());
    const call = modernCall("repertoire.themes");
    const { result: r, records } = await logsOf(async () => post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("repertoire")}` }));
    expect(r.status).toBe(200);
    const rpc = await rpcOf(r);
    expect(rpc["error"]).toBeUndefined();
    const result = rpc["result"] as { isError?: boolean; content: { type: string; text: string }[] };
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "The tool failed." }]);
    expect(records.find((x) => x["tool"] === "repertoire.themes")).toMatchObject({ motif: "repertoire", outcome: "tool_error", reason: "tools-call:motif:unavailable" });
  });
});

describe("security: given a Visitor's Grant with Repertoire's Public Scope", () => {
  it("when it calls each curation Tool by name, then Cadence answers the unknown-Tool error, as for a Tool that doesn't exist, and Repertoire is never asked (B24)", async () => {
    const h = await harness(freshEnv());
    for (const name of CURATION_TOOLS) {
      const c = modernCall(name, { reference: "P-1" });
      const { result: r, records } = await logsOf(async () => post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("repertoire")}` }));
      expect(r.status, name).toBe(200);
      expect(await r.json(), name).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
      expect(records.find((x) => x["worker"] === "cadence"), name).toMatchObject({ outcome: "refused", motif: null, reason: "tools-call:unknown_tool" });
    }
  });
});

// Cadence replaces the text of every Motif error (CAD-0002), so an import
// refused as an error reached the Owner as "Invalid arguments." and no more.
describe("given the Owner's Grant with repertoire:curate, and an import Repertoire refuses (REP-0020)", () => {
  it("when it is called, then the client reads which Proposal, which field and what to do, in an answer that isn't an error", async () => {
    const h = await harness(freshEnv(), { authority: testAuthority({ curator: { subject: REPERTOIRE_OWNER, scopes: "repertoire:curate" } }) });
    const call = modernCall("repertoire.import", { proposals: ["{"] });
    const { result: r, records } = await logsOf(async () => post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("curator")}` }));
    const result = (await rpcOf(r))["result"] as { isError?: boolean; content: { text: string }[] };
    expect(result.isError ?? false).toBe(false);
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      imported: [],
      refused: [{ proposal: 1, problems: [{ path: "$", rule: "malformed_json", fix: "This isn't valid JSON. Send each Proposal as the JSON text of one object." }] }],
      note: expect.stringMatching(/^Nothing was stored\. Fix the refused Proposals, then import all of them again\. /) as string,
    });
    expect(records.find((x) => x["worker"] === "cadence")).toMatchObject({ motif: "repertoire", tool: "repertoire.import", outcome: "ok" });
  });
});
