// FUG-0019 PR 2b: readDraft, how Overture gets the draft behind a draft link
// (D-463). The page read's rules, with a count and claims of its own, and no
// Copy. Security scenarios first (D-35); the last block crosses the real
// Fugue bundle. Every value is synthetic.
import { createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";
import { testAuthority, testToken } from "@polyphony/testkit/authority";
import { TEST_ISSUER, TEST_KEY, bytesOfHex } from "@polyphony/testkit/claims";
import * as pool from "cloudflare:test";
import { createExecutionContext } from "cloudflare:test";
import { env as testEnv } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { OWNER_SUBJECT } from "../../motif-fugue/test/fixtures/config.ts";
import type { DraftReadAnswer } from "../src/domain/draft_read.ts";
import { MAX_PAGE_ANSWER_BYTES } from "../src/domain/limits.ts";
import { PAGE_GRANT } from "../src/domain/page_read.ts";
import { PublicChat } from "../src/index.ts";
import { createPublicChat } from "../src/shell/public_chat.ts";
import { type Harness, connect, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";
import { rpcAnswer } from "./elicitation/form_motif.ts";
import { MANIFESTS, ONLINE, RID, SECRET as MOTIF_TEXT, type World, after, askByHand, err, ok, world } from "./page_read_world.ts";
import { TEST_HEALTH_POLICY } from "./registry/fixtures.ts";
import { type Step, answered, disable, manifestOf, probe, resetClock } from "./registry/states.ts";

afterEach(resetClock);

const LINK = "s3cret-Of_a-draft-link-0123456789-abcdefghi";
const TOOL = "fugue.shared_draft";
const manifest = JSON.parse(manifestOf("fugue", ["fugue.latest", TOOL])) as { tools: { name: string }[] };
const withPageTool = JSON.stringify({ ...manifest, tools: manifest.tools.map((t) => (t.name === TOOL ? { ...t, required_scope: "fugue:preview" } : t)) });
const WITH_DRAFTS = { ...MANIFESTS, MOTIF_FUGUE: answered(withPageTool) };
const ON: readonly Step[] = [probe(WITH_DRAFTS), probe(WITH_DRAFTS), probe(WITH_DRAFTS)];
const SHOWN = { draft: "shown", kind: "post", slug: "first-post", code: "4821", change: "new", document: { title: MOTIF_TEXT, blocks: [{ kind: "text", text: "Words." }] } };
const UNAVAILABLE = { lockdown: "off", problem: "unavailable" };
const NOT_FOUND = '{"lockdown":"off","draft":"not_found"}';

/** A world whose Fugue has the Tool behind a link and answers it with SHOWN. */
async function drafts(overrides: Record<string, unknown> = {}, ...steps: Step[]): Promise<World> {
  const w = await world(overrides, ...(steps.length > 0 ? steps : ON));
  w.fugue.answer = () => ok(SHOWN);
  return w;
}
async function readText(w: Pick<World, "env" | "ctx">, secret: unknown = LINK, deadlineMs: unknown = 1_000): Promise<string> {
  return new TextDecoder().decode(await createPublicChat().readDraft(w.env, w.ctx, secret as string, deadlineMs as number, RID));
}
const read = async (...a: Parameters<typeof readText>) => JSON.parse(await readText(...a)) as DraftReadAnswer;
const limiter = (success: boolean, keys: string[] = []) => ({ keys, PAGE_LIMIT: { limit: async (o: { key: string }) => (keys.push(o.key), { success }) } });

describe("security: what Fugue is asked, and as whom", () => {
  it("given a link's secret, then Fugue gets that alone, under the chat Subject, the Grant page and fugue:preview alone", async () => {
    const w = await drafts();
    expect(await read(w)).toEqual({ lockdown: "off", ...SHOWN });
    expect(w.fugue.calls.map((c) => [c.tool, JSON.parse(c.args), c.rest])).toEqual([[TOOL, { secret: LINK }, [null, null, null]]]);
    const keys = await createVerifyingKeys(TEST_ISSUER, [{ kid: TEST_KEY.kid, publicKey: bytesOfHex(TEST_KEY.publicKeyHex) }]);
    if (!keys.ok) throw new Error("keys");
    const v = await verifyClaims(w.fugue.calls[0]?.signed ?? "", keys.value, "fugue", Math.floor(Date.now() / 1000));
    // Counterpoint sets this Grant itself, so this also holds Cadence's PAGE_GRANT equal to it.
    expect(v.ok && v.value.claims).toMatchObject({ subject: "chat", grant: PAGE_GRANT, scopes: ["fugue:preview"], request: RID });
  });

  it("given the public chat, when it lists Tools or calls this one by name, then it is not there, as a Tool that doesn't exist", async () => {
    const w = await drafts();
    const chat = createPublicChat();
    expect(await chat.listTools(w.env)).not.toContain(TOOL);
    const call = (name: string) => chat.callTool(w.env, name, JSON.stringify({ secret: LINK }), RID);
    expect(await call(TOOL)).toBe(await call("fugue.nope"));
    expect(w.calls()).toBe(0);
  });

  it("given an Owner's Grant that holds all it can, when it lists Tools or calls this one by name, then the same", async () => {
    const w = await drafts();
    const scopes = "fugue:read fugue:respond fugue:read_private fugue:write";
    const h = await harness(w.env, { authority: testAuthority({ owner: { subject: OWNER_SUBJECT, scopes }, asks: { subject: OWNER_SUBJECT, scopes: `${scopes} fugue:preview` } }) });
    const client = await connect(h, "2026-07-28", "owner");
    const names = (await client.listTools()).tools.map((t) => t.name);
    await client.close();
    expect(names).toContain("fugue.latest");
    expect(names).not.toContain(TOOL);
    const call = async (name: string, token: string) => {
      const c = modernCall(name, { secret: LINK });
      return (await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken(token)}` })).text();
    };
    expect(await call(TOOL, "owner")).toBe(await call("fugue.nope", "owner"));
    // A token that names the Scope, which Fermata never makes, opens nothing either.
    expect(await call(TOOL, "asks")).not.toContain(MOTIF_TEXT);
    expect(w.calls()).toBe(0);
  });
});

describe("security: a wrong secret says nothing, and tries are counted", () => {
  it("given a secret of the wrong form, then the answer is an unknown one's, byte for byte, and Fugue is not asked", async () => {
    const w = await drafts();
    w.fugue.answer = () => ok({ draft: "not_found" });
    expect(await readText(w)).toBe(NOT_FOUND);
    expect(w.calls()).toBe(1);
    for (const wrong of ["", LINK.slice(1), `${LINK}A`, `${LINK.slice(1)} `, `${LINK.slice(1)}é`, `${LINK}\n`, "../../pages/home", LINK.repeat(2_000), "\ud800"]) {
      expect(await readText(w, wrong), wrong.slice(0, 50)).toBe(NOT_FOUND);
    }
    expect(w.calls()).toBe(1);
  });

  it("given tries past the count of draft pages, then Fugue is not asked, and the count is no other page's", async () => {
    const l = limiter(false);
    const w = await drafts({ PAGE_LIMIT: l.PAGE_LIMIT });
    expect(await read(w)).toEqual(UNAVAILABLE);
    expect([l.keys, w.calls()]).toEqual([["page:draft"], 0]);
  });

  it.each<[string, unknown]>([
    ["missing", undefined],
    ["throwing", { limit: async () => Promise.reject(new Error("down")) }],
    ["odd", { limit: async () => ({ success: "yes" }) }],
    ["silent", { limit: () => after(1_500, "") }],
  ])("given the limiter is %s, then nothing is read", async (_, PAGE_LIMIT) => {
    const w = await drafts({ PAGE_LIMIT });
    expect(await read(w, LINK, 200)).toEqual(UNAVAILABLE);
    expect(w.calls()).toBe(0);
  });
});

describe("security: no draft shows in Lockdown, or while Fugue is off", () => {
  it.each(["on", "unknown"])("given Lockdown is %s, then only that comes back, whatever the secret", async (lockdown) => {
    const w = await drafts({ FERMATA: { lockdownState: async () => lockdown } });
    for (const secret of [LINK, "short"]) expect(await read(w, secret)).toEqual({ lockdown });
    expect(w.calls()).toBe(0);
  });

  const down = { ...WITH_DRAFTS, MOTIF_FUGUE: "TransportFailed" as const };
  it.each<[string, Step[]]>([
    ["Disabled", [...ON, disable("fugue")]],
    ["Offline", [...ON, probe(down), probe(down), probe(down)]],
    ["older, without the Tool", [...ONLINE]],
    ["not in the registry", [probe({ MOTIF_TONIC: MANIFESTS.MOTIF_TONIC })]],
  ])("given Fugue %s, then the draft is unavailable, uncontacted", async (_, steps) => {
    const w = await drafts({}, ...steps);
    expect(await read(w)).toEqual(UNAVAILABLE);
    expect(w.calls()).toBe(0);
  });
});

describe("security: only a draft's answer in its own form passes", () => {
  it.each<[string, () => string | Promise<string>]>([
    ["an error with detail", () => err("internal")],
    ["markup", () => `<script>${MOTIF_TEXT}</script>`],
    ["a throw", async () => Promise.reject(new Error(MOTIF_TEXT))],
    ["another word", () => ok({ draft: MOTIF_TEXT })],
    ["no object", () => ok(MOTIF_TEXT)],
    ["a member more", () => ok({ ...SHOWN, html: MOTIF_TEXT })],
    ["a member more on a no", () => ok({ draft: "changed", document: MOTIF_TEXT })],
    ["a member less", () => ok({ ...SHOWN, code: undefined })],
    ["another kind", () => ok({ ...SHOWN, kind: "note" })],
    ["a code that isn't four digits", () => ok({ ...SHOWN, code: "48211" })],
    ["a slug that isn't one", () => ok({ ...SHOWN, slug: "../x" })],
    ["another change", () => ok({ ...SHOWN, change: "same as" })],
    ["a document that is no object", () => ok({ ...SHOWN, document: [MOTIF_TEXT] })],
    ["two texts", () => JSON.stringify({ kind: "ok", content: [{ type: "text", text: JSON.stringify(SHOWN) }, { type: "text", text: MOTIF_TEXT }] })],
    ["too much", () => ok({ ...SHOWN, document: { title: MOTIF_TEXT, words: "é".repeat(MAX_PAGE_ANSWER_BYTES / 2) } })],
  ])("given Fugue answers %s, then the draft is unavailable, and its text is in no answer or log line", async (_, answer) => {
    const w = await drafts();
    w.fugue.answer = answer;
    const { result, lines } = await logsOf(() => readText(w, LINK, 5_000));
    expect(JSON.parse(result)).toEqual(UNAVAILABLE);
    expect(lines.join("\n")).not.toContain(MOTIF_TEXT);
  });

  it.each<[string, unknown[]]>([
    ["a secret that isn't text", [7]],
    ["no deadline", [LINK, 0]],
    ["a deadline that is no number", [LINK, "soon"]],
  ])("given %s, then it is a bad request", async (_, args) => {
    const w = await drafts();
    expect(await read(w, ...(args as []))).toEqual({ problem: "bad_request" });
    expect(w.calls()).toBe(0);
  });
});

describe("security: the log names what happened, never the link", () => {
  it.each<[string, () => string | Promise<string>, string, string]>([
    ["shows the draft", () => ok(SHOWN), "ok", "page:draft-read"],
    ["says it changed", () => ok({ draft: "changed" }), "ok", "page:draft-read:changed"],
    ["finds nothing", () => ok({ draft: "not_found" }), "ok", "page:draft-read:not_found"],
    ["fails", () => err("unavailable"), "tool_error", "page:draft-read:motif_error"],
    ["answers something else", () => ok({}), "bad_answer", "page:draft-read:bad_answer"],
    ["throws", async () => Promise.reject(new Error(LINK)), "motif_error", "page:draft-read:transport"],
  ])("given Fugue %s, then one line says so with no secret, slug, code or word of the draft", async (_, answer, outcome, reason) => {
    const w = await drafts();
    w.fugue.answer = answer;
    const { records, lines } = await logsOf(() => read(w));
    const mine = records.filter((r) => String(r.reason).startsWith("page"));
    expect(mine.map((r) => [r.request_id, r.outcome, r.motif, r.tool, r.reason])).toEqual([[RID, outcome, "fugue", TOOL, reason]]);
    for (const text of [LINK, MOTIF_TEXT, "first-post", '"4821"', "Words."]) expect(lines.join("\n")).not.toContain(text);
  });
});

describe("given a slow or failing Fugue", () => {
  it("when it is slower than the deadline, then the draft is unavailable in time, and no breaker opens", async () => {
    const w = await drafts();
    w.fugue.answer = () => after(400, ok(SHOWN));
    const { got, tookMs } = await askByHand([w.fugue], () => read(w, LINK, 100));
    expect(got).toEqual(UNAVAILABLE);
    expect(tookMs).toBeLessThanOrEqual(100);
    for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after * 2; i++) await read(w, LINK, 20);
    w.fugue.answer = () => ok(SHOWN);
    expect(await read(w)).toMatchObject({ draft: "shown" });
  });

  it("when it throws again and again, then the breaker opens and it is left alone", async () => {
    const w = await drafts();
    w.fugue.answer = async () => Promise.reject(new Error("down"));
    for (let i = 0; i < TEST_HEALTH_POLICY.isolate_open_after; i++) expect(await read(w)).toEqual(UNAVAILABLE);
    const before = w.calls();
    w.fugue.answer = () => ok(SHOWN);
    expect(await read(w)).toEqual(UNAVAILABLE);
    expect(w.calls()).toBe(before);
  });
});

describe("given the real Fugue behind the binding", () => {
  const e = testEnv as unknown as Record<"TEST_FUGUE_ASKING" | "TEST_FUGUE_ASKING_DB" | "TEST_FUGUE_MIGRATIONS", unknown>;
  const { applyD1Migrations } = pool as unknown as { applyD1Migrations(db: unknown, migrations: unknown): Promise<void> };
  beforeAll(() => applyD1Migrations(e.TEST_FUGUE_ASKING_DB, e.TEST_FUGUE_MIGRATIONS));

  it("when the Owner's agent stores a draft and its link is read, then the draft comes back; when it stores another, then the link says changed", async () => {
    const env = freshEnv({}, { MOTIF_FUGUE: e.TEST_FUGUE_ASKING });
    const h: Harness = await harness(env, { authority: testAuthority({ writer: { subject: OWNER_SUBJECT, scopes: "fugue:read fugue:write" } }) });
    const draft = async (text: string) => {
      const c = modernCall("fugue.draft_page", { page: { slug: "a-page", title: "A page", published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z", revision: 1, blocks: [{ kind: "text", text }] } });
      const r = (await rpcAnswer(await post(h, c.body, { ...c.headers, authorization: `Bearer ${testToken("writer")}` }))).result as { content: { text: string }[] };
      return JSON.parse(r.content[0]?.text ?? "") as { link: { url: string } };
    };
    const secret = (await draft("Plain kohlrabi words.")).link.url.slice("https://example.com/draft/".length);
    const answer = async (s: string): Promise<unknown> => JSON.parse(new TextDecoder().decode(await new PublicChat(createExecutionContext(), env as never).readDraft(s, 5_000, RID)));
    expect(await answer(secret)).toMatchObject({ lockdown: "off", draft: "shown", kind: "page", slug: "a-page", change: "new", code: expect.stringMatching(/^[0-9]{4}$/) as string, document: { title: "A page" } });
    expect(JSON.stringify(await answer(secret))).toContain("kohlrabi");
    expect(await answer(LINK)).toEqual({ lockdown: "off", draft: "not_found" });
    await draft("Other words.");
    expect(await answer(secret)).toEqual({ lockdown: "off", draft: "changed" });
  });
});
