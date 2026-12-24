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
const UPDATE = `the page's words and its accessibility snapshot differ. If the page is right, write the snapshot again, with POLYPHONY_A11Y=1 set: development/scripts/check.sh --only pins --only fetch --only tools --only browsers, then in edge/workers/overture: pnpm exec playwright test test/a11y --update-snapshots=changed`;

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
// Tags split a sentence in one and not in the other, so spaces don't count.
const squash = (s: string) => s.replace(/\s+/g, "");

/** The words in a page's body. */
function pageWords(html: string): string {
  const body = html.slice(html.indexOf("<body"));
  return squash(body.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/g, "").replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e));
}

/** A YAML scalar as Playwright writes one: plain, or in double quotes. */
const scalar = (s: string): string => (s.startsWith('"') ? (JSON.parse(s) as string) : s);

/** The words a snapshot holds: each text, and the names of what is named by its own text. A line it can't read is refused, not skipped. */
function snapshotWords(yaml: string): string {
  const words = yaml.trimEnd().split("\n").map((line) => {
    const item = line.trim().replace(/^- /, "");
    if (item.startsWith("/url: ")) return "";
    const named = /^(heading|link|button|region|navigation|group) ("(?:[^"\\]|\\.)*")(?: \[[^\]]+\])*:?$/.exec(item);
    // A region, navigation or group is named by a heading or label that has a line of its own.
    if (named) return /^(heading|link|button)$/.test(named[1] ?? "") ? scalar(named[2] ?? "") : "";
    const text = /^(?:paragraph|listitem|text|strong): (.+)$/.exec(item);
    if (text) return scalar(text[1] ?? "");
    if (/^[a-z]+:$/.test(item)) return "";
    throw new Error(`a snapshot line this test can't read: ${line}`);
  });
  return squash(words.join(""));
}

const pages = [
  { slug: "privacy", html: privacySamples.map(renderPrivacyHtml) },
  { slug: "terms", html: termsSamples.map(renderTermsHtml) },
];

describe.each(pages)("given the $slug page's samples", ({ slug, html }) => {
  it("then each has one committed snapshot, and no snapshot is left over", () => {
    const files = readdirSync(SNAPSHOTS).filter((f) => f.startsWith(`${overtureSite.name}.${slug}.`)).sort();
    expect(files).toEqual(html.map((_, i) => `${overtureSite.name}.${slug}.${i}.aria.yml`));
  });

  it.each(html.map((h, i) => ({ h, i })))("then sample $i's snapshot holds the page's words, in the page's order", ({ h, i }) => {
    const page = pageWords(h);
    expect(page).not.toBe("");
    expect(snapshotWords(readFileSync(new URL(`${overtureSite.name}.${slug}.${i}.aria.yml`, SNAPSHOTS), "utf8")), UPDATE).toBe(page);
  });
});
