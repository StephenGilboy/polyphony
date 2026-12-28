// OVT-0016 PR 3: what a Post's page tells search engines and link previews
// beyond every other page. Pure; through the Worker in
// test/compose/post.test.ts, and any words at all in test/compose/head.test.ts.
import { describe, expect, it } from "vitest";
import { MAX_DESCRIPTION, withPicture } from "../../src/domain/head.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { postSubject } from "../../src/domain/compose/post.ts";
import { SAMPLE_LATEST, SAMPLE_POST, paragraph, readPost } from "../fixtures/fugue.ts";
import { POST_PATH, SLUG, composePost, fromCopy, postPage, postsPage } from "../fixtures/posts.ts";

const ADDRESS = `https://example.com${POST_PATH}`;
const metas = (head: string, name: string) => [...head.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`, "g"))].map((m) => m[1]);
const data = (head: string) => [...head.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => JSON.parse(m[1] ?? "") as Record<string, unknown>);

describe("given a published Post", () => {
  const { head, twin } = postPage(SAMPLE_POST);

  it("then its description is its summary, and its type is article with both its dates", () => {
    for (const name of ["description", "og:description"]) expect(metas(head, name)).toEqual(["What this place is for."]);
    expect(metas(head, "og:type")).toEqual(["article"]);
    expect(metas(head, "article:published_time")).toEqual(["2026-12-12T09:30:00Z"]);
    expect(metas(head, "article:modified_time")).toEqual(["2026-12-14T10:00:00Z"]);
  });

  it("then one block of structured data names its title without the site's name, its dates, its author and its address, and no picture while the page names the site's", () => {
    expect(data(head)).toEqual([
      {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: "A first post",
        datePublished: "2026-12-12T09:30:00Z",
        dateModified: "2026-12-14T10:00:00Z",
        author: { "@type": "Person", name: "Example Owner", url: "https://example.com/" },
        url: ADDRESS,
      },
    ]);
    expect(metas(head, "og:image")).toHaveLength(1);
  });

  it("then with a picture of its own the page and the data name that one, and it says the title and who wrote it", () => {
    const { view } = postPage(SAMPLE_POST);
    expect(view.pictured).toEqual({ title: "A first post", small: "Post by Example Owner" });
    const own = renderPage(withPicture(view, { version: "abc", alt: "A first post" }));
    expect(metas(own, "og:image")).toEqual([`${ADDRESS}.png?v=abc`]);
    expect(metas(own, "og:image:alt")).toEqual(["A first post"]);
    expect(data(own)[0]).toMatchObject({ "@type": "BlogPosting", image: `${ADDRESS}.png?v=abc` });
  });

  it("then the title for previews is still the page's, and the twin's text says none of this", () => {
    expect(metas(head, "og:title")).toEqual(["A first post - Example Site"]);
    expect(twin).not.toMatch(/BlogPosting|schema\.org|09:30:00/);
  });

  it("then an edit's new title, summary and date are the ones it tells", () => {
    const edited = postPage(readPost([], { title: "Another title", summary: "Other words.", updated: "2026-12-20T08:00:00Z" })).head;
    expect(data(edited)[0]).toMatchObject({ headline: "Another title", datePublished: "2026-12-12T09:30:00Z", dateModified: "2026-12-20T08:00:00Z" });
    expect(metas(edited, "description")).toEqual(["Other words."]);
  });

  it("then a summary longer than a description is cut as every description is, and one that fits is whole", () => {
    const summary = `${"a".repeat(MAX_DESCRIPTION - 1)}.`;
    expect(metas(postPage(readPost([], { summary })).head, "description")).toEqual([summary]);
    expect(metas(postPage(readPost([], { summary: `One. ${"b".repeat(290)}` })).head, "description")).toEqual(["One."]);
  });

  it("then a Copy tells the same as the Post did", () => {
    expect(postPage(null, fromCopy(SAMPLE_POST, 600)).head).toBe(head);
  });
});

describe("given a page that isn't one Post's", () => {
  it("then the list of Posts is a website, described by its lead, with no article's data", () => {
    const { head, view } = postsPage(SAMPLE_LATEST);
    expect(view.pictured).toBeUndefined();
    expect(metas(head, "og:type")).toEqual(["website"]);
    expect(metas(head, "description")).toEqual(["Posts by Example Owner, newest first."]);
    expect(head).not.toMatch(/article:|ld\+json/);
  });
});

describe("security: given a Post that can't be shown, or an answer with a wrong date", () => {
  it.each<[string, unknown]>([
    ["nothing", null],
    ["another Post", readPost([paragraph("w") as never], { slug: "another-post" })],
    ["a publish date that isn't a time", readPost([], { published: '2026-12-12"><script>' })],
    ["an update with a zone of its own", readPost([], { updated: "2026-12-14T10:00:00+02:00" })],
    ["a day the month doesn't have", readPost([], { updated: "2026-02-30T10:00:00Z" })],
  ])("then with %s there is no type, date or structured data", (_, value) => {
    expect(composePost(value)).toMatchObject({ status: 503, view: { path: null } });
    expect(postPage(value).head).not.toMatch(/og:|article:|ld\+json|description/);
  });

  it("then the author and every address come from the site's config, never from the answer", () => {
    const answer = { ...readPost([], { author: "Someone Else", url: "https://evil.example/" } as never), author: "Someone Else" };
    const text = postSubject("https://other.example", SLUG, "Another Owner").read(answer);
    expect(text?.article).toEqual({ headline: "A first post", published: "2026-12-12T09:30:00Z", updated: "2026-12-14T10:00:00Z", author: "Another Owner" });
    expect(postPage(answer).head).not.toMatch(/Someone Else|evil/);
  });
});
