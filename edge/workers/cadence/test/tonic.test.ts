// TON-0005 PR 3: Cadence with its MOTIF_TONIC binding to the real Tonic
// bundle (vitest.config.ts), configured as staging runs it until the Owner's
// first publish (TON-0007): good claims and a publish key set, but no signed
// Profile, so every Tool answers Unavailable. No Cadence source file changes for this (product O3):
// the binding alone makes Tonic's Tools reachable.
import { testToken } from "@polyphony/testkit/authority";
import { describe, expect, it } from "vitest";
import { connect, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

/** Tonic's Tools as its manifest names them (TON-0001, TON-0004): every one needs tonic:read. */
const TONIC_TOOLS = ["tonic.contact", "tonic.profile", "tonic.projects", "tonic.review_findings", "tonic.search", "tonic.skills", "tonic.work_history"];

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

describe("given a Visitor's Grant with tonic:read (the Public scope set)", () => {
  it("when the client lists tools, then Tonic's Tools are listed, each named tonic.*, and no Tool it may not call", async () => {
    const h = await harness(freshEnv());
    const client = await connect(h, "2026-07-28", "other");
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(TONIC_TOOLS);
    await client.close();
  });

  it("when tonic.profile is called before any Profile is published, then the answer is Tonic's Unavailable error, through the real binding", async () => {
    const h = await harness(freshEnv());
    const call = modernCall("tonic.profile");
    const { result: r, records } = await logsOf(async () => post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("other")}` }));
    expect(r.status).toBe(200);
    const rpc = await rpcOf(r);
    expect(rpc["error"]).toBeUndefined();
    expect(rpc["result"]).toMatchObject({ isError: true, content: [{ type: "text", text: "The tool failed." }] });
    expect(JSON.stringify(rpc["result"])).not.toMatch(/Robin|forge\.example|PROFILE|profile\/current/);
    // Cadence reached Tonic and logged Tonic's own Unavailable, not a transport failure.
    const line = records.find((x) => x["tool"] === "tonic.profile");
    expect(line).toMatchObject({ motif: "tonic", outcome: "tool_error", reason: "tools-call:motif:unavailable" });
  });
});

describe("security: given a Grant without tonic:read", () => {
  it("when it calls tonic.profile by name, then Cadence answers 403 insufficient_scope and lists no Tonic Tool", async () => {
    const h = await harness(freshEnv());
    const call = modernCall("tonic.profile");
    const r = await post(h, call.body, call.headers);
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    const client = await connect(h, "2026-07-28", "reader");
    expect((await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("tonic."))).toEqual([]);
    await client.close();
  });
});

describe("security: given Tool arguments that try to smuggle claims or headers to Tonic", () => {
  it.each([["claims"], ["authorization"], ["x-polyphony-scopes"], ["_meta"]])("an argument named %s is Tonic's invalid arguments, never read as claims", async (key) => {
    const h = await harness(freshEnv());
    const call = modernCall("tonic.profile", { [key]: "tonic:write" });
    const r = await post(h, call.body, { ...call.headers, authorization: `Bearer ${testToken("other")}` });
    expect(r.status).toBe(200);
    const rpc = await rpcOf(r);
    expect(rpc["result"]).toMatchObject({ isError: true, content: [{ type: "text", text: "Invalid arguments." }] });
    expect(JSON.stringify(rpc)).not.toContain("tonic:write");
  });
});
