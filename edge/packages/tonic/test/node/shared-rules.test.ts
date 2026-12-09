// TON-0001: Tonic's copies of shared rules, held to the originals until
// FU-176 makes one copy. Runs in Node: it reads files outside the package.
//  - The email and phone net against Arpeggio's shared vectors (FU-074), read
//    in place, through both the text path and the URL path, with no
//    normalisation (plan review note 2).
//  - D-121's link-text rule against fugue-core: the vague list and the fold's
//    tables read from the Rust source, and a case table taken from
//    fugue-core's link-text tests (plan review note 1).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COMBINING, LOOK_ALIKES, PRECOMPOSED, fold } from "../../src/domain/fold.ts";
import { VAGUE_LINK_TEXTS, isVagueLinkText } from "../../src/domain/link.ts";
import { containsEmailAddress, containsPhoneNumber } from "../../src/domain/net.ts";
import { parseProfileDocument } from "../../src/domain/parse.ts";
import { rejection, withValue } from "../helpers.ts";

const repo = resolve(import.meta.dirname, "..", "..", "..", "..", "..");
const read = (path: string): string => readFileSync(resolve(repo, path), "utf8");

type Vectors = { email: { refuse: string[]; pass: string[] }; phone: { refuse: string[]; pass: string[] } };
const vectors = JSON.parse(read("crates/arpeggio-core/tests/fixtures/pii_vectors.json")) as Vectors;
const refuse = [...vectors.email.refuse, ...vectors.phone.refuse];
const pass = [...vectors.email.pass, ...vectors.phone.pass];

/** Through the text path: a text field of the document. */
function viaText(s: string): ReturnType<typeof parseProfileDocument> {
  return parseProfileDocument(JSON.stringify(withValue(["roles", 0, "summary"], s)));
}

/** Through the URL path: percent-encoded into a link's path. */
function viaUrl(s: string): ReturnType<typeof parseProfileDocument> {
  return parseProfileDocument(JSON.stringify(withValue(["contact", 0, "url"], `https://forge.example.org/${encodeURIComponent(s)}`)));
}

describe("security: the email and phone net agrees with Arpeggio's on every shared vector (FU-074)", () => {
  it("the vectors include full-width at-signs and digits", () => {
    expect(refuse.some((s) => s.includes("\uFF20"))).toBe(true);
    expect(refuse.some((s) => s.includes("\uFE6B"))).toBe(true);
    expect(refuse.some((s) => /[\uFF10-\uFF19]/.test(s))).toBe(true);
  });

  it.each(vectors.email.refuse.map((s) => [s]))("refuses the email vector %j", (s) => {
    expect(containsEmailAddress(s)).toBe(true);
  });
  it.each(vectors.email.pass.map((s) => [s]))("passes the email vector %j", (s) => {
    expect(containsEmailAddress(s)).toBe(false);
  });
  it.each(vectors.phone.refuse.map((s) => [s]))("refuses the phone vector %j", (s) => {
    expect(containsPhoneNumber(s)).toBe(true);
  });
  it.each(vectors.phone.pass.map((s) => [s]))("passes the phone vector %j", (s) => {
    expect(containsPhoneNumber(s)).toBe(false);
  });

  it.each(refuse.map((s) => [s]))("refuses %j in a text field and in a URL", (s) => {
    const text = viaText(s);
    expect(text.ok ? null : text.error.rule).toBe("contact_detail");
    const url = viaUrl(s);
    expect(url.ok ? null : url.error.rule).toBe("contact_detail");
  });

  it.each(pass.map((s) => [s]))("passes %j in a text field and in a URL", (s) => {
    expect(viaText(s).ok).toBe(true);
    expect(viaUrl(s).ok).toBe(true);
  });
});

describe("D-121's link-text rule is fugue-core's", () => {
  const content = read("crates/fugue-core/src/content.rs");
  const foldRs = read("crates/fugue-core/src/fold.rs");

  it("the vague list equals content.rs's VAGUE_LINK_TEXTS", () => {
    const block = /const VAGUE_LINK_TEXTS: &\[&str\] = &\[([\s\S]*?)\];/.exec(content)?.[1] ?? "";
    const list = [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    expect(list.length).toBeGreaterThan(0);
    expect(VAGUE_LINK_TEXTS).toEqual(list);
  });

  it("the fold's tables equal fold.rs's", () => {
    const section = (name: string): string => new RegExp(`const ${name}: [^=]*= &\\[([\\s\\S]*?)\\];`).exec(foldRs)?.[1] ?? "";
    const precomposed = [...section("PRECOMPOSED").matchAll(/\((0x[0-9A-F]+), (0x[0-9A-F]+), '(\w)'\)/g)].map((m) => [Number(m[1]), Number(m[2]), m[3]]);
    const lookAlikes = [...section("LOOK_ALIKES").matchAll(/\('\\u\{([0-9A-F]+)\}', '(\w)'\)/g)].map((m) => [String.fromCodePoint(parseInt(m[1] ?? "", 16)), m[2]]);
    const combining = [...section("COMBINING").matchAll(/\((0x[0-9A-F]+), (0x[0-9A-F]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(precomposed.length).toBeGreaterThan(50);
    expect(lookAlikes.length).toBeGreaterThan(40);
    expect(combining.length).toBeGreaterThan(3);
    expect(PRECOMPOSED).toEqual(precomposed);
    expect(LOOK_ALIKES).toEqual(lookAlikes);
    expect(COMBINING).toEqual(combining);
  });

  it("folds as fugue-core's fold tests say", () => {
    for (const s of ["R\u00e9sum\u00e9", "RE\u0301SUME\u0301", "\uff52\uff45\uff53\uff55\uff4d\uff45", "r\u0435sum\u0435", "  resume  "]) expect(fold(s)).toBe("resume");
    expect(fold("a \t\u3000 b")).toBe("a b");
  });

  // fugue-core's tests/publishing.rs, given_a_post_or_note_with_link_text_that_is_a_bare_url_or_says_here...:
  // the link texts (without Markdown) and their URLs.
  it.each([
    ["here", "https://e.example.com/"],
    ["Click HERE", "https://e.example.com/"],
    [" here ", "https://e.example.com/"],
    ["read more", "https://e.example.com/"],
    ["link", "https://e.example.com/"],
    ["https://e.example.com/", "https://e.example.com/"],
    ["e.example.com/a", "https://e.example.com/a"],
    ["www.example.com", "https://www.example.com/"],
    ["\u201Chere\u201D", "https://e.example.com/"],
    ["e.example.com.", "https://e.example.com/"],
  ])("refuses the link text %j for %s", (label, url) => {
    expect(isVagueLinkText(label, url)).toBe(true);
  });

  it.each([
    ["the release notes", "https://e.example.com/"],
    ["where the data lives", "https://e.example.com/"],
    ["the fold function", "https://e.example.com/"],
    ["Go", "https://go.dev/"],
  ])("accepts the link text %j for %s", (label, url) => {
    expect(isVagueLinkText(label, url)).toBe(false);
  });

  it("applies to every link label in the document", () => {
    for (const path of [
      ["person", "links", 0, "label"],
      ["roles", 0, "sources", 0, "link", "label"],
      ["projects", 0, "links", 0, "label"],
      ["contact", 0, "label"],
    ]) {
      expect(rejection(withValue(path, "Click here")).rule).toBe("vague_link_text");
    }
  });
});
