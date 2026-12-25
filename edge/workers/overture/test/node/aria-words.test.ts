// The legal pages' accessibility snapshots hold the pages' own words. The
// browser check that compares whole snapshots runs only at night (D-354,
// D-378), so without this a pull request can change the words and leave the
// snapshot behind, as #605 did (FU-997, FU-1004). No browser here: this compares the
// text, in order, and leaves roles, levels and states to the nightly.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { overtureSite, privacySamples, termsSamples } from "../fixtures/a11y-site.ts";
import { renderPrivacyHtml, renderTermsHtml } from "../../src/domain/pages.ts";

const SNAPSHOTS = new URL("../a11y/__aria__/a11y.spec.ts/", import.meta.url);
// Named whole, on its own, so that CI's planner (affected.py) can follow it.
const CHECK = "development/scripts/check.sh";
const UPDATE = `the page's words and its accessibility snapshot differ. If the page is right, write the snapshot again. From the repository's root:
export POLYPHONY_A11Y=1
${CHECK} --only pins --only fetch --only tools --only browsers
(cd edge/workers/overture && PLAYWRIGHT_BROWSERS_PATH="$PWD/../../../target/browsers/trees" pnpm exec playwright test test/a11y --project chromium -g "/(privacy|terms) .*ARIA snapshot" --update-snapshots=changed)
`;

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
// Tags split a sentence in one and not in the other, so spaces don't count.
const squash = (s: string) => s.replace(/\s+/g, "");

/** The words in a page's body. */
function pageWords(html: string): string {
  const body = html.slice(html.indexOf("<body"));
  return squash(body.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/g, "").replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e));
}

/** A YAML value as Playwright writes one: plain, or in double quotes. */
const value = (s: string): string => (s.startsWith('"') ? (JSON.parse(s) as string) : s);

/** A line's key and value. Playwright puts the whole key in single quotes when a name holds, say, a colon and a space. */
function keyAndValue(item: string): { readonly key: string; readonly text: string | null } | null {
  const m = /^(?:'((?:[^']|'')*)'|((?:[^":]|"(?:[^"\\]|\\.)*")+))(?::(?: (.+))?)?$/.exec(item);
  if (!m) return null;
  return { key: m[1]?.replaceAll("''", "'") ?? m[2] ?? "", text: m[3] ?? null };
}

/** The words a snapshot holds: each text, and the names of what is named by its own text. A line it can't read is refused, not skipped. */
function snapshotWords(yaml: string): string {
  const words = yaml.trimEnd().split("\n").map((line) => {
    const read = keyAndValue(line.trim().replace(/^- /, ""));
    if (read?.key === "/url") return "";
    const named = /^(heading|link|button|region|navigation|group) ("(?:[^"\\]|\\.)*")(?: \[[^\]]+\])*$/.exec(read?.key ?? "");
    // A region, navigation or group is named by a heading or label that has a line of its own.
    if (named && read?.text === null) return /^(heading|link|button)$/.test(named[1] ?? "") ? value(named[2] ?? "") : "";
    if (read && read.text !== null && /^(paragraph|listitem|text|strong|code)$/.test(read.key)) return value(read.text);
    if (read && read.text === null && /^[a-z]+$/.test(read.key)) return "";
    throw new Error(`this test can't read a line of the snapshot yet. The page and its snapshot may both be right: teach snapshotWords, in this file, to read it: ${line}`);
  });
  return squash(words.join(""));
}

describe("given the lines Playwright writes", () => {
  it("then a name or text is read whether or not YAML needs it quoted, and inline code is read", () => {
    const lines = [
      `- 'region "Warranty: the Owner''s"':`,
      `  - 'heading "Warranty: the Owner''s" [level=2]'`,
      "  - paragraph:",
      `    - text: "Kept: \\"as is\\""`,
      "    - code: on the schedule",
      `    - 'link "See: \\"terms\\""':`,
      "      - /url: /terms",
    ].join("\n");
    expect(snapshotWords(lines)).toBe(squash(`Warranty: the Owner's Kept: "as is" on the schedule See: "terms"`));
  });

  it.each(["- table: a cell", '- img "A picture"', "- heading Unquoted", '- paragraph "Named": text'])("then a line it doesn't know is refused, with what to do: %s", (line) => {
    expect(() => snapshotWords(line)).toThrow("teach snapshotWords");
  });
});

const pages = [
  { slug: "privacy", html: privacySamples.map(renderPrivacyHtml) },
  { slug: "terms", html: termsSamples.map(renderTermsHtml) },
];

describe.each(pages)("given the $slug page's samples", ({ slug, html }) => {
  it("then each has one committed snapshot, and no snapshot is left over", () => {
    const files = readdirSync(SNAPSHOTS).filter((f) => f.startsWith(`${overtureSite.name}.${slug}.`)).sort();
    expect(files, UPDATE).toEqual(html.map((_, i) => `${overtureSite.name}.${slug}.${i}.aria.yml`));
  });

  it.each(html.map((h, i) => ({ h, i })))("then sample $i's snapshot holds the page's words, in the page's order", ({ h, i }) => {
    const page = pageWords(h);
    expect(page).not.toBe("");
    expect(snapshotWords(readFileSync(new URL(`${overtureSite.name}.${slug}.${i}.aria.yml`, SNAPSHOTS), "utf8")), UPDATE).toBe(page);
  });
});
