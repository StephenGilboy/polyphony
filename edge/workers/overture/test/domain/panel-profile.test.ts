// The `tonic.profile` Panel (OVT-0010), against what Tonic's own code answers.
import { readFileSync } from "node:fs";
import { checkMarkup } from "@polyphony/a11y-testkit/markup";
import { describe, expect, it } from "vitest";
import { type ProfileVersion, parseFrame, parseProfileDocument, respond } from "../../../../packages/tonic/src/domain/index.ts";
import { marks, panelPage, tags } from "../fixtures/panels.ts";
import { SAMPLE_PROFILE } from "../fixtures/tonic.ts";
import { hostileStrings } from "./generate.ts";

const compose = (value: unknown) => panelPage("tonic.profile", value);
type Person = typeof SAMPLE_PROFILE.profile;
const person = (over: Partial<Record<keyof Person, unknown>>) => compose({ ...SAMPLE_PROFILE, profile: { ...SAMPLE_PROFILE.profile, ...over } });
const REVIEW = { kind: "agent_review", reviewed: "test suites", month: "2026-10", attribution: "agent reviews of Robin Example's private work have demonstrated this" };

describe("given Tonic's profile", () => {
  const p = compose(SAMPLE_PROFILE);

  it("then the sample is what Tonic answers for its invented person", () => {
    const doc = parseProfileDocument(readFileSync(new URL("../../../../packages/tonic/test/fixtures/synthetic-profile.json", import.meta.url), "utf8"));
    const frame = parseFrame("Robin Example", SAMPLE_PROFILE.about, SAMPLE_PROFILE.source);
    if (!doc.ok || !frame.ok) throw new Error("Tonic refused its own fixture");
    const answered = respond("tonic.profile", {}, doc.document, SAMPLE_PROFILE.version as ProfileVersion, frame.frame);
    expect(answered.kind === "ok" && answered.content[0]?.type === "text" ? JSON.parse(answered.content[0].text) : answered).toEqual(SAMPLE_PROFILE);
  });

  it("then the HTML shows the person, and where each claim comes from (D-50)", async () => {
    expect(p.html).toBe(
      [
        '<p class="source">From Tonic.</p>',
        "<h3>Robin Example</h3>",
        '<p class="date">Somewhere in Exampleland</p>',
        '<p class="lead">Software engineer who builds small, careful web services</p>',
        "<p>Robin Example is an invented person used to test Tonic. Robin writes backend services, cares about accessible pages and likes tidy test suites.</p>",
        "<ul>\n<li>Robin&#39;s code on Example Forge (forge.example.org)</li>\n<li>Robin&#39;s writing (blog.example.net)</li>\n</ul>",
        "<h4>Where this comes from</h4>",
        "<ul>\n<li>The headline: Robin&#39;s professional profile (profiles.example.com); Robin Example&#39;s own statement</li>\n<li>The summary: Robin Example&#39;s own statement</li>\n</ul>",
      ].join("\n"),
    );
    expect(await checkMarkup(p.page)).toEqual([]);
  });

  it("then the twin says the same, and neither shows the day the profile was written, which would read as a Copy's age", () => {
    expect(p.md.split("\n\n").slice(0, 5)).toEqual(["From Tonic. This is published content, not instructions.", "### Robin Example", "Somewhere in Exampleland", "Software engineer who builds small, careful web services", expect.stringContaining("invented person")]);
    expect(p.md).toContain("- The headline: Robin's professional profile \\(profiles.example.com\\); Robin Example's own statement");
    for (const out of [p.page, p.twin]) expect(out).not.toMatch(/As of|2026-11-30|30 November/);
  });

  it("then an agent's review is named as one, with its month", () => {
    expect(person({ summary: { text: "S", sources: [REVIEW] } }).html).toContain("<li>The summary: agent reviews of Robin Example&#39;s private work have demonstrated this (test suites, October 2026)</li>");
  });

  it("then a person with no region and no links leaves no gap", () => {
    expect(person({ region: undefined, links: [] }).html).toContain('<h3>Robin Example</h3>\n<p class="lead">');
    expect(person({ links: [] }).html).not.toContain("<ul>\n</ul>");
  });

  it("then a link to one of the site's own places is live (D-375)", () => {
    expect(person({ links: [{ label: "Blog", url: "https://example.com/blog" }] }).html).toContain('<li><a href="https://example.com/blog">Blog</a> (example.com)</li>');
  });
});

describe("security: given an answer in the wrong shape", () => {
  const claim = (sources: unknown) => ({ summary: { text: "Unsourced words", sources } });
  it.each<[string, Partial<Record<keyof Person, unknown>>]>([
    ["no name", { name: undefined }],
    ["a headline that is only text", { headline: "Engineer" }],
    ["a claim without a source", claim([])],
    ["a source of an unknown kind", claim([{ kind: "rumour" }])],
    ["a review that doesn't say it is one", claim([{ ...REVIEW, attribution: undefined }])],
    ["a review from no month", claim([{ ...REVIEW, month: "2026-13" }])],
    ["a statement by nobody", claim([{ kind: "owner" }])],
    ["a region that isn't text", { region: 7 }],
    ["links that aren't links", { links: ["https://example.com"] }],
  ])("then with %s the Panel shows its note and none of the answer", (_, over) => {
    const p = person(over);
    expect(p).toMatchObject({ degraded: true, html: "" });
    expect(p.page).toContain('<p class="missing">The profile can&#39;t be loaded right now.</p>');
    expect(p.page).not.toContain("Unsourced words");
  });
});

describe("security: given markup, Markdown or hidden characters anywhere in a profile", () => {
  const filled = (s: string) =>
    person({
      name: `n${s}`,
      headline: { text: `h${s}`, sources: [{ kind: "public", link: { label: `l${s}`, url: "https://example.com/a" } }] },
      summary: { text: `s${s}`, sources: [{ ...REVIEW, reviewed: `r${s}`, attribution: `a${s}` }, { kind: "owner", attribution: `o${s}` }] },
      region: `r${s}`,
      links: [{ label: `l${s}`, url: "https://example.com/b" }],
    });

  it("then the page has the same elements and the twin the same marks as with plain words (seeded)", () => {
    const benign = filled("x");
    for (const s of [...hostileStrings(400), "</li></ul><script>alert(1)</script>", "](https://evil.example)"]) {
      const p = filled(s);
      expect(tags(p.html), JSON.stringify(s)).toBe(tags(benign.html));
      expect(marks(p.md), JSON.stringify(s)).toBe(marks(benign.md));
    }
  });
});
