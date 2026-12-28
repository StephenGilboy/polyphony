// FUG-0014 PR 2b, in the Workers runtime: the Owner's Pages through
// @polyphony/fugue. Every rule is fugue-core's (check_page_draft,
// page_publish_diff, next_page_index, the fugue-page-index-v1 envelope);
// these tests check the package reaches them, passes the Page as text,
// signs only bytes the core built, and never reads a Post index as a Page
// index or back. Security scenarios first (D-35), then acceptance (D-32).
import {
  type PageIndex,
  checkPage,
  checkPageDraft,
  importIndexSigningKey,
  notFound,
  pageDiff,
  pageIndexAtLeast,
  pageListing,
  publicPage,
  nextPageIndexQuestion,
  publishPageIndex,
  signNextPageIndex,
  unpublishPageIndex,
  unpublishPageQuestion,
  verifyPageIndex,
  verifyPostIndex,
} from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import { INDEX_KEY, NOW, signIndex, stagingIndexText } from "./fixtures/fugue";
import { errorOf, rules, value, world } from "./helpers";

const JWK = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });

function pageText(slug: string, revision: number, words = "Build things that leave power with people.", extra: unknown[] = []): string {
  return JSON.stringify({
    slug,
    title: "Welcome",
    published: "2027-01-01T10:00:00Z",
    updated: "2027-01-02T09:30:00Z",
    revision,
    blocks: [{ kind: "text", text: words }, { kind: "panel", panel: "fugue.latest", args: {} }, ...extra],
  });
}

async function drafted(text: string) {
  const { config } = await world();
  return value(checkPageDraft(text, "staging", NOW, "", config));
}

/** Publishes `slug`'s draft over `previous` with `slot`, signs and verifies it: the new index. */
async function published(previous: PageIndex | undefined, slug: string, slot: "home" | "none" | undefined, revision = 1): Promise<PageIndex> {
  const { config, indexKeys } = await world();
  const d = await drafted(pageText(slug, revision));
  const replaces = previous?.index.generation ?? 0;
  const next = value(publishPageIndex(previous, { slug, version: d.version, text: d.text, slot, replaces }, "staging", NOW, "", config));
  const signed = value(await signNextPageIndex(next, value(await importIndexSigningKey(JWK, indexKeys))));
  return value(await verifyPageIndex(signed, indexKeys, "staging", replaces));
}

describe("security: a Page draft is checked in Rust from its text", () => {
  it("given a Poll Block, a nested fugue.page Panel or an Owner Tool as a Panel, then refused by path and rule with no sample", async () => {
    const { config } = await world();
    const poll = { kind: "poll", id: "pick", question: "Which?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    expect(rules(checkPageDraft(pageText("welcome", 1, "Words.", [poll]), "staging", NOW, "", config))).toEqual(["interactive_on_page"]);
    const nested = { kind: "panel", panel: "fugue.page", args: { slug: "about" } };
    expect(rules(checkPageDraft(pageText("welcome", 1, "Words.", [nested]), "staging", NOW, "", config))).toEqual(["panel_source"]);
    const owner = { kind: "panel", panel: "fugue.drafts", args: {} };
    const r = checkPageDraft(pageText("welcome", 1, "Words.", [owner]), "staging", NOW, "", config);
    expect(rules(r)).toEqual(["unknown_panel_kind"]);
    expect(JSON.stringify(r)).not.toContain("fugue.drafts");
  });

  it("given the run's own credential in the Page's text, then run_credential, and the credential never comes back", async () => {
    const { config } = await world();
    const own = INDEX_KEY.jwk.d ?? "";
    const r = checkPageDraft(pageText("welcome", 1, `Key ${own} here.`), "staging", NOW, own, config);
    expect(rules(r)).toEqual(["run_credential"]);
    expect(JSON.stringify(r)).not.toContain(own);
  });

  it("given a stored Page's text, then checkPage gives the same Page with its text as a tree, and refuses another text without a sample", async () => {
    const page = value(checkPage((await drafted(pageText("welcome", 1, "Two *words*."))).text));
    expect(page).toMatchObject({ slug: "welcome", title: "Welcome", revision: 1 });
    expect(page.blocks).toEqual([
      { type: "block", block: { kind: "text", text: { nodes: [{ kind: "paragraph", content: [{ kind: "text", text: "Two " }, { kind: "emphasis", content: [{ kind: "text", text: "words" }] }, { kind: "text", text: "." }] }] } } },
      { type: "panel", kind: "fugue.latest", args: {} },
    ]);
    const refused = checkPage(JSON.stringify({ slug: "welcome", secretish: "Unseen words" }));
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).not.toContain("Unseen words");
  });
});

describe("security: a Page index and a Post index never read as each other", () => {
  it("given a signed Page index, then verifyPostIndex refuses it; given a signed Post index, then verifyPageIndex refuses it", async () => {
    const { indexKeys } = await world();
    const signedPage = await signedPageText(undefined, "welcome", "home");
    expect(rules(await verifyPostIndex(signedPage, indexKeys, "staging", 0))).toEqual(["malformed_envelope"]);
    const signedPost = await signIndex(await stagingIndexText());
    expect(rules(await verifyPageIndex(signedPost, indexKeys, "staging", 0))).toEqual(["malformed_envelope"]);
  });

  it("given a forged handle, a Slot word outside the list or a replaces that isn't a count, then malformed and nothing to sign", async () => {
    const { config } = await world();
    const d = await drafted(pageText("welcome", 1));
    const page = await published(undefined, "welcome", "home");
    expect(errorOf(publishPageIndex({ ...page }, { slug: "about", version: d.version, text: d.text, slot: "home", replaces: 1 }, "staging", NOW, "", config)).type).toBe("MalformedInput");
    expect(errorOf(publishPageIndex(page, { slug: "welcome", version: d.version, text: d.text, slot: "sidebar" as never, replaces: 1 }, "staging", NOW, "", config)).type).toBe("MalformedInput");
    expect(errorOf(publishPageIndex(page, { slug: "welcome", version: d.version, text: d.text, slot: "home", replaces: -1 }, "staging", NOW, "", config)).type).toBe("MalformedInput");
    expect(errorOf(pageDiff(page, "", d.text, "HOME" as never, "staging", NOW, "", config)).type).toBe("MalformedInput");
  });

  it("given a Page index older than the floor, then index_went_back; exactly at the floor, then it is accepted", async () => {
    const { indexKeys } = await world();
    const signed = await signedPageText(undefined, "welcome", "home");
    expect(value(await verifyPageIndex(signed, indexKeys, "staging", 1)).index.generation).toBe(1);
    expect(rules(await verifyPageIndex(signed, indexKeys, "staging", 2))).toEqual(["index_went_back"]);
  });
});

/** The signed text of the first Page index listing `slug` with `slot`. */
async function signedPageText(previous: PageIndex | undefined, slug: string, slot: "home" | "none" | undefined): Promise<string> {
  const { config, indexKeys } = await world();
  const d = await drafted(pageText(slug, 1));
  const next = value(publishPageIndex(previous, { slug, version: d.version, text: d.text, slot, replaces: previous?.index.generation ?? 0 }, "staging", NOW, "", config));
  return value(await signNextPageIndex(next, value(await importIndexSigningKey(JWK, indexKeys))));
}

describe("acceptance: Pages are drafted, diffed, published into Slots and unpublished by the core", () => {
  it("given a Page, then its canonical text and version come back, and it is new against no index, taking home", async () => {
    const { config } = await world();
    const d = await drafted(pageText("welcome", 1));
    expect(d.slug).toBe("welcome");
    expect(d.version).toMatch(/^[0-9a-f]{64}$/);
    const diff = value(pageDiff(undefined, "", d.text, "home", "staging", NOW, "", config));
    expect(diff.status).toBe("new");
    expect(diff.slots).toEqual([{ slot: "home", from: null, to: "welcome" }]);
  });

  it("given welcome in home, when about is published with home, then home moves and welcome stays published", async () => {
    const { config } = await world();
    const first = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("about", 1));
    const diff = value(pageDiff(first, "", d.text, "home", "staging", NOW, "", config));
    expect(diff.slots).toEqual([{ slot: "home", from: "welcome", to: "about" }]);
    const next = value(publishPageIndex(first, { slug: "about", version: d.version, text: d.text, slot: "home", replaces: 1 }, "staging", NOW, "", config));
    expect(next.status).toEqual({ unchanged: false, generation: 2, slots: [{ slot: "home", from: "welcome", to: "about" }] });
  });

  it("given the listed version published again with the same Slot, then unchanged; with slot none, then only the Slot changes", async () => {
    const { config } = await world();
    const first = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("welcome", 1));
    const same = value(publishPageIndex(first, { slug: "welcome", version: d.version, text: d.text, slot: "home", replaces: 1 }, "staging", NOW, "", config));
    expect(same.status).toEqual({ unchanged: true, generation: 1, slots: [] });
    const kept = value(publishPageIndex(first, { slug: "welcome", version: d.version, text: d.text, slot: undefined, replaces: 1 }, "staging", NOW, "", config));
    expect(kept.status.unchanged).toBe(true);
    const cleared = await published(first, "welcome", "none");
    expect(cleared.index.generation).toBe(2);
    expect(cleared.index.pages).toEqual([{ slug: "welcome", version: d.version, revision: 1 }]);
  });

  it("given a stale replaces, or an unpublish of a slug not listed, then the core's refusal", async () => {
    const { config } = await world();
    const first = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("about", 1));
    expect(rules(publishPageIndex(first, { slug: "about", version: d.version, text: d.text, slot: undefined, replaces: 0 }, "staging", NOW, "", config))).toEqual(["replaces_stale"]);
    expect(rules(unpublishPageIndex(first, "about", 1, "staging", NOW, config))).toEqual(["not_listed"]);
    const gone = value(unpublishPageIndex(first, "welcome", 1, "staging", NOW, config));
    expect(gone.status).toEqual({ unchanged: false, generation: 2, slots: [{ slot: "home", from: "welcome", to: null }] });
  });
});

// ------------------------------------------------------------ PR 3: fugue.page

describe("security: fugue.page reads a Page only as the signed Page index lists it (PR 3)", () => {
  it("given text that isn't the listed version, a slug or Slot not listed, or a bad address, then refused, never answered", async () => {
    const { config } = await world();
    const index = await published(undefined, "welcome", "home");
    const other = await drafted(pageText("welcome", 1, "Planted words."));
    const r = publicPage(index, { slot: "home" }, other.text, config);
    expect(rules(r)).toEqual(["hash_mismatch"]);
    expect(JSON.stringify(r)).not.toContain("Planted words");
    expect(value(pageListing(index, { slug: "about" }))).toBeNull();
    expect(rules(publicPage(index, { slug: "about" }, other.text, config))).toEqual(["not_listed"]);
    for (const at of [{ slot: "none" }, { slot: "footer" }, { slug: "Not A Slug" }, { slug: "welcome", slot: "home" }, {}]) {
      expect(errorOf(pageListing(index, at as never)).type, JSON.stringify(at)).not.toBe("Refused");
    }
    expect(errorOf(publicPage({ index: index.index } as never, { slot: "home" }, other.text, config)).type).toBe("MalformedInput");
  });

  it("given a held Page index, then pageIndexAtLeast passes at its generation and refuses it under a higher floor", async () => {
    const index = await published(undefined, "welcome", "home");
    expect(value(pageIndexAtLeast(index, 1))).toBeNull();
    expect(rules(pageIndexAtLeast(index, 2))).toEqual(["index_went_back"]);
  });
});

describe("acceptance: fugue.page's answer by Slot and by slug (PR 3)", () => {
  it("given welcome in home, then the listed version is found by both, and the answer holds its Blocks and Page Blocks placed where it was read", async () => {
    const { config } = await world();
    const index = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("welcome", 1));
    expect(value(pageListing(index, { slot: "home" }))).toEqual({ slug: "welcome", version: d.version });
    expect(value(pageListing(index, { slug: "welcome" }))).toEqual({ slug: "welcome", version: d.version });
    const read = value(publicPage(index, { slot: "home" }, d.text, config));
    expect(read.panelLeftOut).toBe(false);
    const home = read.answer;
    expect(home.body).toMatchObject({ slug: "welcome", slot: "home", revision: 1 });
    expect(home.body.panels).toEqual({ place: "home", blocks: [{ type: "own" }, { type: "panel", kind: "fugue.latest", args: {} }] });
    expect(value(publicPage(index, { slug: "welcome" }, d.text, config)).answer.body.panels.place).toBe("path");
    // The same frame as every public answer, so not-found and a Page differ only in body.
    const missing = value(notFound(config));
    expect({ ...home, body: null }).toEqual({ ...missing, body: null });
  });

  it("given a published Page with a Panel kind this Fugue doesn't have, then panelLeftOut says so and the answer never does (FU-877)", async () => {
    const { config, indexKeys } = await world();
    const known = pageText("welcome", 1);
    const gone = pageText("welcome", 1, undefined, [{ kind: "panel", panel: "site.later", args: { secret: "zucchini" } }]);
    const read = async (text: string) => {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
      const version = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
      const json = JSON.stringify({ environment: "staging", generation: 1, pages: [{ slug: "welcome", version, revision: 1, slot: "home" }], unpublished: [] });
      const index = value(await verifyPageIndex(await signIndex(json, undefined, undefined, "fugue-page-index-v1"), indexKeys, "staging", 0));
      return value(publicPage(index, { slot: "home" }, text, config));
    };
    const [whole, cut] = [await read(known), await read(gone)];
    expect(whole.panelLeftOut).toBe(false);
    expect(cut.panelLeftOut).toBe(true);
    expect(JSON.stringify(cut.answer)).toBe(JSON.stringify(whole.answer));
  });
});

describe("the Confirmation question for a Page (FUG-0018)", () => {
  it("given a publish's next Page index, then the core's question about that draft; a forged handle or an unpublish's index has none", async () => {
    const { config } = await world();
    const index = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("about", 1));
    const next = value(publishPageIndex(index, { slug: "about", version: d.version, text: d.text, slot: "home", replaces: 1 }, "staging", NOW, "", config));
    expect(value(nextPageIndexQuestion(next))).toMatch(/^Publish this page on your site[?] .*in place of the page "welcome".*"about"/);
    expect(value(nextPageIndexQuestion(next, { origin: "https://example.com", code: "0007" }))).toContain(" on example.com/draft/ and show the code 0007. ");
    // FU-1076: "about" is new, so it has no address to look at; "welcome" is public, so a move of the Slot names it.
    const site = "https://www.example.com";
    expect(value(nextPageIndexQuestion(next, undefined, site))).toBe(value(nextPageIndexQuestion(next)));
    const welcome = await drafted(pageText("welcome", 1));
    const cleared = value(publishPageIndex(index, { slug: "welcome", version: welcome.version, text: welcome.text, slot: "none", replaces: 1 }, "staging", NOW, "", config));
    expect(value(nextPageIndexQuestion(cleared, undefined, site))).toMatch(/^Change your home page[?] See the page as it is now at example[.]com\/pages\/welcome before you answer[.] /);
    for (const bad of ["example.com", "https://example.com/", "x".repeat(1000)]) expect(nextPageIndexQuestion(cleared, undefined, bad).ok, bad).toBe(false);
    expect(errorOf(nextPageIndexQuestion({ ...next })).type).toBe("MalformedInput");
    const gone = value(unpublishPageIndex(index, "welcome", 1, "staging", NOW, config));
    expect(nextPageIndexQuestion(gone).ok).toBe(false);
  });

  it("given a listed Page's stored text that is missing, too long or another's, then a question without its title; a Page not listed has none", async () => {
    const index = await published(undefined, "welcome", "home");
    const d = await drafted(pageText("welcome", 1));
    expect(value(unpublishPageQuestion(index, "welcome", d.text))).toMatch(/It's your home page.*its title is "Welcome"[.]$/);
    for (const text of [undefined, "", "x".repeat(2 * 1024 * 1024), pageText("about", 1)]) expect(value(unpublishPageQuestion(index, "welcome", text))).toMatch(/Its slug is "welcome"[.]$/);
    expect(value(unpublishPageQuestion(index, "welcome", undefined, "https://www.example.com"))).toMatch(/^Take this page off your site[?] See the page as it is now at example[.]com\/pages\/welcome before you answer[.] /);
    for (const bad of ["example.com", "https://example.com/", "x".repeat(1000)]) expect(unpublishPageQuestion(index, "welcome", d.text, bad).ok, bad).toBe(false);
    expect(unpublishPageQuestion(index, "about", d.text).ok).toBe(false);
    expect(unpublishPageQuestion(index, "Not a slug", d.text).ok).toBe(false);
    expect(errorOf(unpublishPageQuestion({ ...index }, "welcome", d.text)).type).toBe("MalformedInput");
  });
});
