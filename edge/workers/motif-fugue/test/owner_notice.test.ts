// FER-0027 PR 2 (D-467): what Fugue's real answers mean for the Owner
// notice. Cadence reads them (its domain/owner_notice.ts) and Fermata has
// the words (its domain/owner_notice/notice.ts); both files are pure, and
// this is the test that fails if one of the three drifts.
import { asksFirst } from "@polyphony/fugue";
import { beforeEach, describe, expect, it } from "vitest";
import { NOTICED_TOOLS, endOf } from "../../cadence/src/domain/owner_notice.ts";
import { NOTICE_TOOLS } from "../../fermata/src/domain/owner_notice/notice.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { type CallExtra, DB, FORM_META, MANIFEST, YES, body, callWith, fugueClaims, fugueWith, postText, reset } from "./fixtures/world.ts";

beforeEach(reset);

const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const FORMS = { meta: FORM_META };
const NO = JSON.stringify({ confirm: { action: "decline" } });
const owner = () => fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] });
const m = () => fugueWith({ FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }) });

type Args = Record<string, unknown>;
type Answer = Awaited<ReturnType<typeof callWith>>;
const call = (tool: string, args: Args, extra: CallExtra = FORMS, motif = m()): Promise<Answer> => callWith(motif, owner(), tool, args, extra);
const meaning = (r: Answer) => endOf(JSON.stringify(r));

/** Asks, then sends `answer`. */
async function answered(tool: string, args: Args, answer = YES): Promise<Answer> {
  const asked = await call(tool, args);
  if (asked.kind !== "input_required") throw new Error(`expected a question, got ${JSON.stringify(asked)}`);
  expect(meaning(asked)).toBe("nothing");
  return call(tool, args, { ...FORMS, requestState: asked.request_state, inputResponses: answer });
}
async function draft(kind: "post" | "page", slug: string, revision: number): Promise<string> {
  const doc = kind === "post" ? (JSON.parse(postText(slug, revision, `Words ${revision}.`, [], PAST)) as Args) : { slug, title: "A page", ...PAST, revision, blocks: [{ kind: "text", text: `Words ${revision}.` }] };
  const r = await call(`fugue.draft_${kind}`, { [kind]: doc });
  if (r.kind === "input_required") throw new Error("a draft asked");
  return body<{ version: string }>(r).version;
}

describe("the three lists", () => {
  it("then every Tool that asks the Owner first is one that Cadence gives notice of and Fermata has words for, and no other is", () => {
    const asks = MANIFEST.tools.map((t) => t.name).filter((t) => asksFirst(t).ok && (asksFirst(t) as { value: unknown }).value === true);
    expect(asks.length).toBeGreaterThan(0);
    expect([...NOTICED_TOOLS].toSorted()).toEqual(asks.toSorted());
    expect([...NOTICE_TOOLS].toSorted()).toEqual(asks.toSorted());
  });
});

describe("given Fugue's own answers, when Cadence reads them", () => {
  it("then a Post's publish, new version, take-down and deletion are changes, and a question, a no, a refusal and an unchanged publish aren't", async () => {
    const one = await draft("post", "a-post", 1);
    const publish = { slug: "a-post", version: one, replaces: 0 };
    expect(meaning(await call("fugue.publish_post", publish, {}))).toBe("nothing");
    expect(meaning(await answered("fugue.publish_post", publish, NO))).toBe("nothing");
    expect(meaning(await answered("fugue.publish_post", publish))).toBe("changed");
    // Drafted again and named again: published already.
    await draft("post", "a-post", 1);
    expect(meaning(await call("fugue.publish_post", { ...publish, replaces: 1 }))).toBe("nothing");
    const two = await draft("post", "a-post", 2);
    expect(meaning(await call("fugue.publish_post", { slug: "a-post", version: two, replaces: 7 }))).toBe("nothing");
    expect(meaning(await answered("fugue.publish_post", { slug: "a-post", version: two, replaces: 1 }))).toBe("changed");
    expect(meaning(await call("fugue.withdraw_version", { slug: "a-post", version: two }))).toBe("nothing");
    expect(meaning(await answered("fugue.withdraw_version", { slug: "a-post", version: one }))).toBe("changed");
    expect(meaning(await answered("fugue.unpublish_post", { slug: "a-post", replaces: 2 }))).toBe("changed");
    expect(meaning(await call("fugue.unpublish_post", { slug: "a-post", replaces: 3 }))).toBe("nothing");
    expect(meaning(await call("fugue.publish_post", { slug: "a-post" }))).toBe("nothing");
  });

  it("then a Page that takes, keeps or frees the home Slot says so", async () => {
    const one = await draft("page", "a-page", 1);
    expect(meaning(await answered("fugue.publish_page", { slug: "a-page", version: one, replaces: 0 }))).toBe("changed");
    expect(meaning(await answered("fugue.publish_page", { slug: "a-page", version: one, replaces: 1, slot: "home" }))).toBe("home_changed");
    const two = await draft("page", "a-page", 2);
    expect(meaning(await answered("fugue.publish_page", { slug: "a-page", version: two, replaces: 2 }))).toBe("changed");
    expect(meaning(await answered("fugue.unpublish_page", { slug: "a-page", replaces: 3 }))).toBe("home_changed");
  });

  it("security: then a storage fault after the change isn't known, for a Post, a Page and a deletion half done", async () => {
    const faults = async (on: string, run: () => Promise<Answer>): Promise<Answer> => {
      await DB.prepare(`CREATE TRIGGER notice_fault BEFORE ${on} BEGIN SELECT RAISE(ABORT, 'D1 is down'); END`).run();
      try {
        return await run();
      } finally {
        await DB.prepare("DROP TRIGGER notice_fault").run();
      }
    };
    const post = await draft("post", "a-post", 1);
    const published = await faults("INSERT ON post_history", () => answered("fugue.publish_post", { slug: "a-post", version: post, replaces: 0 }));
    expect(published).toMatchObject({ kind: "err", code: "unavailable" });
    expect(meaning(published)).toBeNull();
    // It was a change all the same.
    expect(JSON.stringify(await call("fugue.read", { slug: "a-post" }))).toContain("Words 1.");

    const page = await draft("page", "a-page", 1);
    const paged = await faults("INSERT ON page_history", () => answered("fugue.publish_page", { slug: "a-page", version: page, replaces: 0 }));
    expect(meaning(paged)).toBeNull();
    expect(JSON.stringify(await call("fugue.pages", {}))).toContain('\\"generation\\":1');

    const two = await draft("post", "a-post", 2);
    await answered("fugue.publish_post", { slug: "a-post", version: two, replaces: 1 });
    const three = await draft("post", "a-post", 3);
    await answered("fugue.publish_post", { slug: "a-post", version: three, replaces: 2 });
    const deleted = await faults("DELETE ON post_history", () => answered("fugue.withdraw_version", { slug: "a-post", version: two }));
    expect(meaning(deleted)).toBeNull();
    expect(JSON.stringify(await call("fugue.restore_version", { slug: "a-post", version: two }))).toContain("not_found");
  });

  it("then a Fugue that can't publish at all isn't known either, since it answers the same", async () => {
    const version = await draft("post", "a-post", 1);
    const r = await call("fugue.publish_post", { slug: "a-post", version, replaces: 0 }, FORMS, fugueWith({ FUGUE_INDEX_SIGNING_KEY: undefined }));
    expect(r).toMatchObject({ kind: "err", code: "unavailable" });
    expect(meaning(r)).toBeNull();
  });
});
