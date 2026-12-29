// What each of Fugue's Tools is given (KIT-0002): the index signing key only
// the Owner's Tools (FUG-0004), a sender only the readers' (FUG-0005), and
// the environment itself none. In a file of its own, because it replaces the
// Tools.
import { asksFirst } from "@polyphony/fugue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESPOND_TOOLS } from "../src/domain/manifest.ts";
import { NO_COUNTS, outcome } from "../src/domain/tools.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { response } from "./fixtures/respond.ts";
import { READ_TOOLS, TOOLS, fugueClaims, fugueWith } from "./fixtures/world.ts";
import { REFUSED, callAs } from "./helpers.ts";

type Given = Record<string, unknown>;
const given = vi.hoisted(() => {
  // The set-up file has loaded the Worker already: load it again, with the module below.
  vi.resetModules();
  return [] as { tool: string; ctx: Given }[];
});
vi.mock("../src/shell/tools.ts", () => ({
  runTool: async (args: { tool: string }, ctx: Given) => (given.push({ tool: args.tool, ctx }), outcome(DONE, null, NO_COUNTS)),
}));
const DONE = { kind: "ok", content: [] } as never;

beforeEach(() => void (given.length = 0));

const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });
const HASH = "a".repeat(64);
const SLUG = { slug: "first-post" };
const READING: Record<string, unknown> = { "fugue.latest": {}, "fugue.search": { words: "gate" }, "fugue.read": SLUG, "fugue.page": { slot: "home" } };
const READERS: Record<string, unknown> = {
  "fugue.respond": response(),
  "fugue.react": { post: "first-post", reaction: "useful" },
  "fugue.vote": { post: "first-post", poll: "favourite", choice: "code" },
  "fugue.my_responses": {},
  "fugue.withdraw": { reference: "00000000-0000-4000-8000-000000000000" },
};
const OWNERS: Record<string, unknown> = {
  "fugue.draft_post": { post: {} },
  "fugue.drafts": {},
  "fugue.show_draft": SLUG,
  "fugue.discard_draft": SLUG,
  "fugue.publish_post": { ...SLUG, version: HASH, replaces: 0 },
  "fugue.unpublish_post": { ...SLUG, replaces: 0 },
  "fugue.restore_version": { ...SLUG, version: HASH },
  "fugue.post_versions": SLUG,
  "fugue.posts": {},
  "fugue.withdraw_version": { ...SLUG, version: HASH },
  "fugue.draft_page": { page: {} },
  "fugue.show_page_draft": SLUG,
  "fugue.discard_page_draft": SLUG,
  "fugue.draft_link": { ...SLUG, kind: "page" },
  "fugue.publish_page": { ...SLUG, version: HASH, replaces: 0 },
  "fugue.unpublish_page": { ...SLUG, replaces: 0 },
  "fugue.pages": {},
};
/** The Tool of a page's call (FUG-0019), and the one shape its claims can have. */
const PAGES: Record<string, unknown> = { "fugue.shared_draft": { secret: "A".repeat(43) } };
const PAGE_CALL = { subject: "chat", grant: "page", scopes: ["fugue:preview"] };
const SCOPES = ["fugue:read", "fugue:read_private", "fugue:respond", "fugue:write"];

/** What `tool` was given, called by `subject` with every Scope of Fugue's. */
async function givenTo(tool: string, args: unknown, subject: string): Promise<Given> {
  const m = fugueWith({ FUGUE_RESPONSES: "open", FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY });
  expect(await callAs(m, fugueClaims(tool in PAGES ? PAGE_CALL : { subject, scopes: SCOPES }), tool, JSON.stringify(args)), tool).toEqual(DONE);
  expect(given.map((g) => g.tool)).toEqual([tool]);
  return given[0]?.ctx ?? {};
}

it("every Tool is in one of the four lists below", () => {
  expect([READING, READERS, OWNERS, PAGES].flatMap((l) => Object.keys(l)).sort()).toEqual([...TOOLS].sort());
  expect(Object.keys(READERS).sort()).toEqual([...RESPOND_TOOLS].sort());
  expect(Object.keys(READING)).toEqual(expect.arrayContaining(READ_TOOLS));
});

describe("security: what a Tool is given", () => {
  // Called by the Owner, so that only the Tool can make the difference.
  it.each(Object.entries(READING))("%s gets no signing key and no sender", async (tool, args) => {
    expect(await givenTo(tool, args, OWNER_SUBJECT)).toMatchObject({ signingKeyText: undefined, sender: undefined });
  });

  it.each(Object.entries(PAGES))("%s gets no signing key, no part of it and no sender", async (tool, args) => {
    expect(await givenTo(tool, args, "chat")).toMatchObject({ signingKeyText: undefined, ownCredential: "", sender: undefined });
  });

  it.each(Object.entries(READERS))("%s gets its sender from the claims, and no signing key", async (tool, args) => {
    const { subject } = fugueClaims();
    const ctx = await givenTo(tool, args, subject);
    expect(ctx).toMatchObject({ signingKeyText: undefined, sender: { wire: { subject }, called: expect.anything() } });
  });

  it.each(Object.entries(OWNERS))("%s gets the signing key, and no sender", async (tool, args) => {
    expect(await givenTo(tool, args, OWNER_SUBJECT)).toMatchObject({ signingKeyText: SIGNING_KEY, sender: undefined });
  });

  it.each(Object.entries({ ...READING, ...READERS, ...OWNERS, ...PAGES }))("%s gets neither the environment nor the claims", async (tool, args) => {
    const ctx = await givenTo(tool, args, tool in OWNERS ? OWNER_SUBJECT : fugueClaims().subject);
    expect(Object.keys(ctx).sort()).toEqual(["asker", "config", "environment", "indexKeys", "keys", "now", "ownCredential", "queue", "sender", "signingKeyText", "siteOrigin", "store"]);
  });

  it.each(Object.entries({ ...READING, ...READERS, ...OWNERS, ...PAGES }))("%s gets who called and what came with the call only if it asks the Owner first", async (tool, args) => {
    const asks = asksFirst(tool);
    const ctx = await givenTo(tool, args, tool in OWNERS ? OWNER_SUBJECT : fugueClaims().subject);
    expect(ctx).toMatchObject({ asker: asks.ok && asks.value === true ? { subject: OWNER_SUBJECT, grant: fugueClaims().grant, input: { meta: null, requestState: null, inputResponses: null } } : undefined });
  });

  it.each(Object.entries(OWNERS))("%s never runs for anyone but the Owner", async (tool, args) => {
    const answer = await callAs(fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY }), fugueClaims({ scopes: SCOPES }), tool, JSON.stringify(args));
    expect(answer).toEqual(REFUSED);
    expect(given).toEqual([]);
  });
});
