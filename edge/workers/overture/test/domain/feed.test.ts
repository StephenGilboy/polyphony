// The feeds (FUG-0010, D-438), pure: what each holds, exactly, and that a
// real parser reads it, whatever is in a Post's words. The Atom feeds go
// through expat, in one Python process for each test.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { feedModel, printFeed } from "../../src/domain/compose/feed.ts";
import { cleanText } from "../../src/domain/compose/text.ts";
import { FEATURED, type LatestItem, NEVER_PUBLISHED, RICH_NOTE, latest, note, paragraph, post } from "../fixtures/fugue.ts";
import { hostileStrings } from "./generate.ts";

const SITE = { origin: "https://example.com", siteName: "Example Site", ownerName: "Example Owner" };
const READ_AT = Date.UTC(2026, 11, 28, 14, 5) / 1000;
const RIGHTS = "Licence: An Example Licence (https://example.com/licence). Shared under an example licence.";
const SECOND = post({ slug: "second-post", title: "The second", summary: "More of it.", feed_at: "2026-12-18T23:59:59Z" });

function printed(value: unknown, site = SITE) {
  const model = feedModel(value, site);
  if (model === null) throw new Error("not the shape");
  return { atom: printFeed("atom", model, READ_AT), json: printFeed("json", model, READ_AT) };
}

/** An element as expat reads it. */
interface Element {
  readonly tag: string;
  readonly attrib: Readonly<Record<string, string>>;
  readonly text: string;
  readonly children: readonly Element[];
}

const READER = `
import json, sys
import xml.etree.ElementTree as ET
def tree(e): return {"tag": e.tag, "attrib": e.attrib, "text": e.text or "", "children": [tree(c) for c in e]}
json.dump([tree(ET.fromstring(d.encode("utf-8"))) for d in json.load(sys.stdin)], sys.stdout)
`;
const readXml = (documents: readonly string[]) => JSON.parse(execFileSync("python3", ["-I", "-c", READER], { input: JSON.stringify(documents), encoding: "utf8", maxBuffer: 1 << 28 })) as Element[];

const NS = "{http://www.w3.org/2005/Atom}";
const all = (e: Element, name: string) => e.children.filter((c) => c.tag === `${NS}${name}`);
const only = (e: Element, name: string): Element => {
  const found = all(e, name);
  if (found.length !== 1 || found[0] === undefined) throw new Error(`${found.length} of ${name}`);
  return found[0];
};
const links = (e: Element) => all(e, "link").map((l) => l.attrib);
/** What an entry is: its elements in order, with no text. */
const shape = (e: Element): unknown => [e.tag, Object.keys(e.attrib).sort(), e.children.map(shape)];

describe("given the newest of the feed, with Notes and a featured Response among the Posts", () => {
  const { atom, json } = printed(latest(SECOND, RICH_NOTE, FEATURED, post()));

  it("then the Atom feed has its required members, and an entry for each Post alone", () => {
    const [feed] = readXml([atom]) as [Element];
    expect(atom).toMatch(/^<\?xml version="1\.0" encoding="utf-8"\?>\n/);
    expect(feed.tag).toBe(`${NS}feed`);
    expect(["id", "title", "updated", "rights"].map((n) => only(feed, n).text)).toEqual(["https://example.com/feed.xml", "Posts - Example Site", "2026-12-18T23:59:59Z", RIGHTS]);
    expect(only(only(feed, "author"), "name").text).toBe("Example Owner");
    expect(links(feed)).toEqual([
      { rel: "self", href: "https://example.com/feed.xml", type: "application/atom+xml" },
      { rel: "alternate", href: "https://example.com/posts", type: "text/html" },
      { rel: "license", href: "https://example.com/licence" },
    ]);
    expect(all(feed, "entry").map((e) => [...["id", "title", "updated", "summary"].map((n) => only(e, n).text), links(e)])).toEqual([
      ["https://example.com/posts/second-post", "The second", "2026-12-18T23:59:59Z", "More of it.", [{ rel: "alternate", href: "https://example.com/posts/second-post", type: "text/html" }]],
      ["https://example.com/posts/a-first-post", "A first post", "2026-12-12T09:30:00Z", "What this place is for.", [{ rel: "alternate", href: "https://example.com/posts/a-first-post", type: "text/html" }]],
    ]);
  });

  it("then the JSON feed is a JSON Feed 1.1 with the same Posts, and its description has the licence", () => {
    const item = (slug: string, title: string, content_text: string, date_modified: string) => ({ id: `https://example.com/posts/${slug}`, url: `https://example.com/posts/${slug}`, title, content_text, date_modified });
    expect(JSON.parse(json)).toEqual({
      version: "https://jsonfeed.org/version/1.1",
      title: "Posts - Example Site",
      home_page_url: "https://example.com/posts",
      feed_url: "https://example.com/feed.json",
      description: RIGHTS,
      authors: [{ name: "Example Owner" }],
      items: [item("second-post", "The second", "More of it.", "2026-12-18T23:59:59Z"), item("a-first-post", "A first post", "What this place is for.", "2026-12-12T09:30:00Z")],
    });
  });

  it("then the Atom feed is as new as its newest entry, wherever that stands", () => {
    const [feed] = readXml([printed(latest(post(), SECOND)).atom]) as [Element];
    expect(only(feed, "updated").text).toBe("2026-12-18T23:59:59Z");
  });
});

describe("given what is in the list", () => {
  const notes = (n: number): LatestItem[] => Array.from({ length: n }, () => note(paragraph("A Note.")));
  const CASES: readonly [string, unknown, number][] = [
    ["nothing ever published", NEVER_PUBLISHED, 0],
    ["one Post", latest(post()), 1],
    ["Notes in front of a Post", latest(...notes(10), post()), 1],
    ["only Notes", latest(...notes(10)), 0],
    ["only entries that are gone (superseded, unpublished or turned off)", latest(), 0],
    ["only a featured Response", latest(FEATURED), 0],
  ];

  it("then each feed is valid with the Posts there are, and an empty Atom feed is dated by when the list was read", () => {
    const feeds = CASES.map(([, value]) => printed(value));
    readXml(feeds.map((f) => f.atom)).forEach((feed, i) => {
      const [what, , count] = CASES[i] as (typeof CASES)[number];
      expect(all(feed, "entry"), what).toHaveLength(count);
      expect(only(feed, "updated").text, what).toBe(count === 0 ? "2026-12-28T14:05:00Z" : "2026-12-12T09:30:00Z");
      expect((JSON.parse(feeds[i]?.json ?? "") as { items: unknown[] }).items, what).toHaveLength(count);
    });
  });
});

describe("given an answer that isn't a list of items", () => {
  it.each<[string, unknown]>([
    ["nothing", null],
    ["no items", { ...latest(), body: {} }],
    ["an item of an unknown kind", latest({ kind: "advert" } as unknown as LatestItem)],
    ["a Post without a title", latest(post({ title: " " }))],
    ["a time that isn't one", latest(post({ feed_at: "2026-02-30T00:00:00Z" }))],
    ["no time", latest(post({ feed_at: undefined as never }))],
    ["a slug with markup", latest(post({ slug: '"><b>' }))],
    ["no licence", { ...latest(post()), licence: undefined }],
  ])("then with %s there is no feed, never an empty one", (_, value) => {
    expect(feedModel(value, SITE)).toBeNull();
  });
});

describe("security: given a licence whose address may not be a link (D-439)", () => {
  it.each(["http://example.com/licence", "javascript:alert(1)", "https://user:pass@example.com/", "https://example.com/\u202elicence", "nowhere"])("then %j is in neither feed, and its name is", (url) => {
    const value = latest(post());
    const { atom, json } = printed({ ...value, licence: { ...value.licence, url } });
    const [feed] = readXml([atom]) as [Element];
    expect(links(feed).map((l) => l["rel"])).toEqual(["self", "alternate"]);
    for (const words of [only(feed, "rights").text, (JSON.parse(json) as { description: string }).description]) expect(words).toBe("Licence: An Example Licence. Shared under an example licence.");
  });
});

describe("security: given a licence whose address has a character XML gives a meaning", () => {
  it("then both feeds parse and have it as it was written", () => {
    const [value, url] = [latest(post()), "https://example.com/licence?a=1&b=2"];
    const { atom, json } = printed({ ...value, licence: { ...value.licence, url } });
    const [feed] = readXml([atom]) as [Element];
    expect(links(feed)).toContainEqual({ rel: "license", href: url });
    for (const words of [only(feed, "rights").text, (JSON.parse(json) as { description: string }).description]) expect(words).toContain(`(${url})`);
  });
});

describe("security: given markup, control characters or broken text in what a feed holds", () => {
  const STRINGS = [...hostileStrings(300), "]]>", "<![CDATA[x]]>", "<!DOCTYPE a [<!ENTITY b SYSTEM 'file:///etc/passwd'>]>&b;", "&#0;", "\u0000\u0008\u000b\u001f\u007f\u0085", "\ufffe", "\uffff", "\ud800", "\udc00x", "\u202e", '" onload="x', "\u{1f3b5}"];
  /** What XML can't hold at all. */
  const inXml = (s: string) => s.replace(/[\ufffe\uffff]/g, "");
  const said = (s: string) => cleanText(s).trim();

  it("then both parse, with the same elements as with plain words, and hold the words as text only (seeded)", () => {
    const feeds = STRINGS.map((s) => printed(latest(post({ title: `t${s}`, summary: `s${s}` }))));
    const [plain, ...read] = readXml([printed(latest(post({ title: "t", summary: "s" }))).atom, ...feeds.map((f) => f.atom)]) as [Element, ...Element[]];
    read.forEach((feed, i) => {
      const s = STRINGS[i] ?? "";
      const entry = only(feed, "entry");
      expect(shape(feed), JSON.stringify(s)).toEqual(shape(plain));
      expect([only(entry, "title").text, only(entry, "summary").text], JSON.stringify(s)).toEqual([inXml(said(`t${s}`)), inXml(said(`s${s}`))]);
      const { items } = JSON.parse(feeds[i]?.json ?? "") as { items: Record<string, string>[] };
      expect(items, JSON.stringify(s)).toEqual([{ id: "https://example.com/posts/a-first-post", url: "https://example.com/posts/a-first-post", title: said(`t${s}`), content_text: said(`s${s}`), date_modified: "2026-12-12T09:30:00Z" }]);
    });
  });

  it("then the site's own names and the licence's words are escaped too", () => {
    const value = latest();
    const { atom } = printed({ ...value, licence: { ...value.licence, name: "<b>\uffff", notice: "]]>&" } }, { ...SITE, siteName: "A & B <i>", ownerName: "O'<Owner>" });
    const [feed] = readXml([atom]) as [Element];
    expect([only(feed, "title").text, only(only(feed, "author"), "name").text, only(feed, "rights").text]).toEqual(["Posts - A & B <i>", "O'<Owner>", "Licence: <b> (https://example.com/licence). ]]>&"]);
  });
});
