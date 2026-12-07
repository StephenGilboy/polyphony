// Acceptance: "Given rendered HTML from a page model, when html-validate runs
// with its accessibility rules, then a missing label, duplicate id, skipped
// heading level, missing lang or invalid ARIA fails, without a browser."
import { describe, expect, it } from "vitest";
import { checkMarkup } from "../src/markup.ts";
import { cleanSite } from "../fixtures/site.ts";
import { renderSamples } from "../src/browser/site.ts";

const page = (body: string, lang = ' lang="en"') =>
  `<!DOCTYPE html>\n<html${lang}>\n<head>\n<meta charset="utf-8">\n<title>Fixture</title>\n</head>\n<body>\n<main>\n<h1>Fixture</h1>\n${body}\n</main>\n</body>\n</html>\n`;

// Spelled in two parts so the no-rule-off guard, which reads this file, does
// not take the test input for a real directive.
const DIRECTIVE = ["html-validate", "disable"].join("-");

const rules = async (html: string) => (await checkMarkup(html)).map((f) => f.rule);

describe("markup from a render function", () => {
  it("given a clean page, then nothing is found", async () => {
    expect(await checkMarkup(page("<p>Hello.</p>"))).toEqual([]);
  });
  it("given a field with no label, then it fails", async () => {
    expect(await rules(page('<input type="text" id="q">'))).toContain("input-missing-label");
  });
  it("given a duplicate id, then it fails", async () => {
    expect(await rules(page('<p id="a">One.</p>\n<p id="a">Two.</p>'))).toContain("no-dup-id");
  });
  it("given a skipped heading level, then it fails", async () => {
    expect(await rules(page("<h3>Too deep</h3>"))).toContain("heading-level");
  });
  it("given no lang, then it fails", async () => {
    expect(await rules(page("<p>Hello.</p>", ""))).toContain("element-required-attributes");
  });
  it("given invalid ARIA (a reference to a missing id), then it fails", async () => {
    expect(await rules(page('<p aria-describedby="nowhere">Hello.</p>'))).toContain("no-missing-references");
  });
  it("given an html-validate directive in the rendered HTML, then it is refused, never obeyed", async () => {
    expect(await rules(page(`<!-- [${DIRECTIVE}-next input-missing-label] -->\n<input type="text" id="q">`))).toEqual(
      expect.arrayContaining(["directive", "input-missing-label"]),
    );
  });
  it("given every sample of the clean fixture site, then nothing is found", async () => {
    for (const { path, html } of renderSamples(cleanSite)) {
      expect({ path, findings: await checkMarkup(html) }).toEqual({ path, findings: [] });
    }
  });
  it("finds each problem as a named finding with a selector and a help link", async () => {
    const [f] = await checkMarkup(page('<p id="a">One.</p>\n<p id="a">Two.</p>'));
    expect(f).toMatchObject({ check: "markup", rule: "no-dup-id" });
    expect(f?.help).toMatch(/^https:\/\/html-validate\.org\/rules\//);
    expect(f?.selector).toContain("p");
  });
});
