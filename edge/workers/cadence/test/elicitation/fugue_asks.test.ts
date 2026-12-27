// FUG-0018 PR 2: Fugue asks the Owner before a Post is published, through
// Cadence's /mcp with the real Fugue bundle bound, its own store migrated
// and its signing key set (vitest.config.ts, "fugue-asking").
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import * as pool from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { OWNER_SUBJECT } from "../../../motif-fugue/test/fixtures/config.ts";
import { type Harness, freshEnv, harness, logsOf, modernCall, post } from "../helpers.ts";
import { CAPABILITIES, rpcAnswer } from "./form_motif.ts";

const e = env as unknown as Record<"TEST_FUGUE_ASKING" | "TEST_FUGUE_ASKING_DB" | "TEST_FUGUE_MIGRATIONS", unknown>;
// The pool's helper, which its types here leave out.
const { applyD1Migrations } = pool as unknown as { applyD1Migrations(db: unknown, migrations: unknown): Promise<void> };

beforeAll(() => applyD1Migrations(e.TEST_FUGUE_ASKING_DB, e.TEST_FUGUE_MIGRATIONS));

const POST = {
  slug: "first-post",
  title: "A first title",
  summary: "A summary.",
  tags: ["writing"],
  published: "2026-01-01T10:00:00Z",
  updated: "2026-01-02T09:30:00Z",
  revision: 1,
  blocks: [{ kind: "text", text: "Plain kohlrabi words." }],
};

type Result = { resultType?: string; requestState?: string; inputRequests?: Record<string, { params: { message: string; requestedSchema: unknown } }>; content?: { text: string }[] };

/** Calls a Tool as the Owner; `more` goes beside its arguments, and `forms` is what the client declares. */
async function callTool(h: Harness, name: string, args: unknown, more: Record<string, unknown> = {}, forms: Record<string, unknown> = { elicitation: { form: {} } }): Promise<Result> {
  const c = modernCall(name, args);
  const params = { ...c.body.params, ...more, _meta: { ...c.body.params._meta, [CAPABILITIES]: forms } };
  const r = await post(h, { ...c.body, params }, { ...c.headers, authorization: `Bearer ${testToken("writer")}` });
  return (await rpcAnswer(r)).result as Result;
}

const answerOf = (r: Result): unknown => JSON.parse(r.content?.[0]?.text ?? "null");

describe("given the Owner's Grant with fugue:write, and a stored draft", () => {
  it("when it is published, then the client gets a form with no fields; a client without forms gets a reason; a yes publishes, once", async () => {
    const h = await harness(freshEnv({}, { MOTIF_FUGUE: e.TEST_FUGUE_ASKING }), { authority: testAuthority({ writer: { subject: OWNER_SUBJECT, scopes: "fugue:read fugue:write" } }) });
    const { version } = answerOf(await callTool(h, "fugue.draft_post", { post: POST })) as { version: string };
    const args = { slug: "first-post", version, replaces: 0 };

    expect(answerOf(await callTool(h, "fugue.publish_post", args, {}, {}))).toMatchObject({ done: false, refusal: "cannot_ask" });

    const { result: asked, lines } = await logsOf(() => callTool(h, "fugue.publish_post", args));
    const question = asked.inputRequests?.["confirm"]?.params;
    expect(question?.message).toMatch(/^Publish this post on your blog[?] .*"A first title"[.]$/);
    expect(question?.requestedSchema).toEqual({ type: "object", properties: {} });
    expect(lines.join("\n")).not.toContain("A first title");
    expect(JSON.stringify(await callTool(h, "fugue.latest", {}))).not.toContain("kohlrabi");

    const yes = { requestState: asked.requestState, inputResponses: { confirm: { action: "accept", content: {} } } };
    expect(answerOf(await callTool(h, "fugue.publish_post", args, yes))).toEqual({ done: true, slug: "first-post", version, generation: 1 });
    expect(answerOf(await callTool(h, "fugue.publish_post", args, yes))).toMatchObject({ done: false, refusal: "question_closed" });
    expect(answerOf(await callTool(h, "fugue.read", { slug: "first-post" }))).toMatchObject({ body: { slug: "first-post" } });
  });
});
