// CTR-0009 PR 1: a Page's Panel Blocks through the package. Every case in
// fixtures/panels_parity.json (written by counterpoint's panels_parity test
// from native Rust) that is JSON is run through checkPageBlocks and must give
// the same answer; then the edge's own refusals (size before copying, inputs
// that can't reach Rust).
import { MAX_PAGE_BLOCKS_BYTES, type PageBlocks, checkPageBlocks } from "@polyphony/counterpoint";
import { describe, expect, expectTypeOf, it } from "vitest";
import parity from "./fixtures/panels_parity.json";
import { errorOf, value } from "./helpers";

type Case = { blocks: string; out: unknown };

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

describe("parity with native Counterpoint", () => {
  it("checkPageBlocks gives Rust's answer for every case that is JSON", () => {
    let ran = 0;
    for (const c of parity.check_page_blocks as Case[]) {
      const blocks = parsed(c.blocks);
      if (blocks === undefined) continue;
      expect(JSON.parse(JSON.stringify(checkPageBlocks(blocks as PageBlocks)))).toEqual(c.out);
      ran += 1;
    }
    expect(ran).toBeGreaterThan(10);
  });
});

describe("Page Blocks at the edge", () => {
  it("accepts listed Panels in the generated type", () => {
    const page: PageBlocks = {
      place: "path",
      blocks: [{ type: "own" }, { type: "panel", kind: "fugue.read", args: { slug: "hello" } }],
    };
    const r = checkPageBlocks(page);
    expectTypeOf(value(r)).toEqualTypeOf<null>();
    expect(value(r)).toBeNull();
  });

  it("refuses an unknown kind by position, never echoing the Page", () => {
    const e = errorOf(checkPageBlocks({ place: "home", blocks: [{ type: "own" }, { type: "panel", kind: "secret.kind", args: {} }] }));
    expect(e).toEqual({ type: "InvalidPanelBlock", detail: { at: 1, why: "UnknownKind" } });
    expect(JSON.stringify(e)).not.toContain("secret");
  });

  it("refuses Blocks over the size limit before copying them into WASM", () => {
    const max = MAX_PAGE_BLOCKS_BYTES;
    const slug = "a".repeat(max);
    const page = { place: "home", blocks: [{ type: "panel", kind: "fugue.read", args: { slug } }] } as PageBlocks;
    const e = errorOf(checkPageBlocks(page));
    expect(e.type).toBe("PageBlocksTooLarge");
    expect(e.detail).toEqual({ len: JSON.stringify(page).length });
  });

  it("refuses input that can't reach Rust unchanged", () => {
    expect(errorOf(checkPageBlocks(null as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkPageBlocks("{}" as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkPageBlocks({ place: "home", blocks: [{ type: "panel", kind: "\ud800", args: {} }] } as never))).toEqual({
      type: "MalformedInput",
    });
  });
});
