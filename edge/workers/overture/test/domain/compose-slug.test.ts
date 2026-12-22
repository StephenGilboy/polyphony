// Which addresses under /pages/ may name a Page (OVT-0011): Fugue's own slug
// form (crates/fugue-core/src/ids.rs, PostSlug), checked before any read.
import { describe, expect, it } from "vitest";
import { isPageSlug } from "../../src/domain/compose/slug.ts";

describe("given a slug", () => {
  it.each(["a", "home", "2026", "how-it-was-built", "a-1-b", "a".repeat(64)])("then %s may name a Page", (s) => {
    expect(isPageSlug(s)).toBe(true);
  });

  it.each(["", "a".repeat(65), "-a", "a-", "a--b", "-", "Home", "a_b", "a b", "a.b", "..", ".", "a/b", "/", "a%2Fb", "%61", "a\n", "a\u0000", "é", "а", "a\u200b", "a?b", "a#b", "constructor "])("security: then %j may not", (s) => {
    expect(isPageSlug(s)).toBe(false);
  });
});
