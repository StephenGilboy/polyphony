// FUG-0011 PR 4: Cadence with its MOTIF_FUGUE binding to the real Fugue
// bundle (vitest.config.ts), as staging runs it before the Owner's first
// publish. No Cadence source file changes for this (product O3): the
// binding alone makes Fugue's Public Tools reachable, and its Owner Tools
// stay behind the Private Scopes.
import { testToken } from "@polyphony/testkit/authority";
import { describe, expect, it } from "vitest";
import { connect, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

/** Fugue's Public Tools: reading (fugue:read) and responding (fugue:respond). */
const PUBLIC_TOOLS = ["fugue.latest", "fugue.my_responses", "fugue.page", "fugue.react", "fugue.read", "fugue.respond", "fugue.search", "fugue.vote", "fugue.withdraw"];

/** The Tool behind a draft link (FUG-0019): only a page of ours calls it, never an app. */
const PAGE_CALL_TOOL = "fugue.shared_draft";

/** Fugue's Owner Tools (fugue:write, fugue:read_private): never listed or callable on a Public Grant. */
const OWNER_TOOLS = [
  "fugue.discard_draft",
  "fugue.discard_page_draft",
  "fugue.draft_link",
  "fugue.draft_page",
  "fugue.draft_post",
  "fugue.drafts",
  "fugue.pages",
  "fugue.post_versions",
  "fugue.posts",
  "fugue.publish_page",
  "fugue.publish_post",
  "fugue.restore_version",
  "fugue.show_draft",
  "fugue.show_page_draft",
  "fugue.unpublish_page",
  "fugue.unpublish_post",
  "fugue.withdraw_version",
];

describe("given a reader's Grant with fugue:read and fugue:respond (the Public Scopes)", () => {
  it("when the client lists tools, then exactly Fugue's Public Tools are listed and no Owner Tool", async () => {
    const h = await harness(freshEnv());
    const client = await connect(h, "2026-07-28", "fugue");
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(PUBLIC_TOOLS);
    await client.close();
  });
});

describe("security: given a reader's Grant with Fugue's Public Scopes", () => {
  it("when it calls each Owner Tool, or the Tool behind a draft link, by name, then Cadence answers the unknown-Tool error, as for a Tool that doesn't exist, and Fugue is never asked", async () => {
    const h = await harness(freshEnv());
    for (const name of [...OWNER_TOOLS, PAGE_CALL_TOOL]) {
      const c = modernCall(name, { slug: "a-post" });
      const { result: r, records } = await logsOf(async () => post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("fugue")}` }));
      expect(r.status, name).toBe(200);
      expect(await r.json(), name).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
      expect(records.find((x) => x["worker"] === "cadence"), name).toMatchObject({ outcome: "refused", motif: null, reason: "tools-call:unknown_tool" });
    }
  });
});
