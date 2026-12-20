// CTR-0009: a Page's Panel Blocks, a planned Page and a Copy's key through
// the package. Every case in fixtures/panels_parity.json (written by
// counterpoint's panels_parity test from native Rust) is run through
// checkPageBlocks (the cases that are JSON), checkPageBlocksText, planPage
// and copyKey and must give the same answer; then the edge's own refusals
// (size before copying, proven by watching the raw exports, and inputs that
// can't reach Rust).
import {
  MAX_PAGE_BLOCKS_BYTES,
  type PageBlocks,
  type PagePlan,
  type PanelArgs,
  type Registry,
  type ViewerTier,
  checkPageBlocks,
  checkPageBlocksText,
  copyKey,
  planPage,
} from "@polyphony/counterpoint";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import parity from "./fixtures/panels_parity.json";
import { errorOf, value } from "./helpers";

type Case = { blocks: string; out: unknown };
type PlanCase = { tier: string; blocks: string; live: string[]; registry: unknown; out: unknown };
type CopyCase = { kind: string; args: string; tier: string; out: unknown };

// Every call that crosses into WASM, by export, with its text's length.
const seen = vi.hoisted(() => ({ calls: [] as { fn: string; len: number }[] }));

vi.mock("../wasm/counterpoint_wasm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../wasm/counterpoint_wasm.js")>();
  return {
    ...actual,
    check_page_blocks(text: string): string {
      seen.calls.push({ fn: "check_page_blocks", len: text.length });
      return actual.check_page_blocks(text);
    },
    plan_page(tier: string, blocks: string, live: string[], registry: string): string {
      seen.calls.push({ fn: "plan_page", len: blocks.length });
      return actual.plan_page(tier, blocks, live, registry);
    },
    copy_key(kind: string, args: string, tier: string): string {
      seen.calls.push({ fn: "copy_key", len: args.length });
      return actual.copy_key(kind, args, tier);
    },
  };
});

const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));
const EMPTY = { version: 0, motifs: {}, history: [] } as unknown as Registry;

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

  it("checkPageBlocksText gives Rust's answer for every case, JSON or not", () => {
    for (const c of parity.check_page_blocks as Case[]) {
      expect(plain(checkPageBlocksText(c.blocks))).toEqual(c.out);
    }
  });

  it("planPage gives Rust's answer for every case", () => {
    const cases = parity.plan_page as PlanCase[];
    expect(cases.length).toBeGreaterThan(10);
    for (const c of cases) {
      expect(plain(planPage(c.tier as ViewerTier, c.blocks, c.live, c.registry as Registry))).toEqual(c.out);
    }
  });

  it("copyKey gives Rust's answer for every case whose arguments are an object", () => {
    let ran = 0;
    for (const c of parity.copy_key as CopyCase[]) {
      const args = parsed(c.args);
      // A repeated key can't survive JSON.parse, and an array isn't PanelArgs.
      if (args === undefined || Array.isArray(args) || /"slug":"a","slug"/.test(c.args)) continue;
      expect(plain(copyKey(c.kind, args as PanelArgs, c.tier as ViewerTier))).toEqual(c.out);
      ran += 1;
    }
    expect(ran).toBeGreaterThan(10);
  });
});

describe("planning at the edge", () => {
  it("gives the plan in the generated type, with the reads for kept Panels only", () => {
    const blocks = JSON.stringify({ place: "home", blocks: [{ type: "own" }, { type: "panel", kind: "site.chat", args: {} }, { type: "panel", kind: "tonic.profile", args: {} }] });
    const r = value(planPage("public", blocks, [], EMPTY));
    expectTypeOf(r).toEqualTypeOf<PagePlan>();
    expect(r).toEqual({ type: "page", items: [{ type: "own", own: 0 }, { type: "panel", section: 1, kind: "site.chat", args: {}, read: null }] });
  });

  it("names the Viewer by tier only: the owner tier builds no Viewer here", () => {
    const blocks = JSON.stringify({ place: "home", blocks: [] });
    expect(errorOf(planPage("owner", blocks, [], EMPTY))).toEqual({ type: "InvalidViewerTier" });
    expect(errorOf(planPage("fugue:read" as ViewerTier, blocks, [], EMPTY))).toEqual({ type: "InvalidViewerTier" });
  });

  it("refuses a repeated key in the stored text, which a parse would have collapsed", () => {
    const text = '{"place":"home","blocks":[{"type":"panel","kind":"fugue.read","args":{"slug":"a","slug":"b"}}]}';
    expect(errorOf(checkPageBlocksText(text)).type).toBe("MalformedPageBlocks");
    expect(errorOf(planPage("public", text, [], EMPTY)).type).toBe("MalformedPageBlocks");
  });

  it("gives a Copy key only for a reading kind on the public tier", () => {
    const k = value(copyKey("fugue.read", { slug: "hello" }, "public"));
    expectTypeOf(k).toEqualTypeOf<string | null>();
    expect(k).toMatch(/^panel-copy:v1:[0-9a-f]{64}$/);
    expect(value(copyKey("fugue.read", { slug: "hello" }, "owner"))).toBeNull();
    expect(value(copyKey("site.chat", {}, "public"))).toBeNull();
    expect(errorOf(copyKey("fugue.write", {}, "public"))).toEqual({ type: "InvalidPanel", detail: { why: "UnknownKind" } });
  });

  it("refuses inputs that can't reach Rust unchanged", () => {
    const blocks = JSON.stringify({ place: "home", blocks: [] });
    expect(errorOf(planPage("public", blocks, "fugue" as never, EMPTY))).toEqual({ type: "MalformedInput" });
    expect(errorOf(planPage("public", blocks, [], null as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(planPage("public", 5 as never, [], EMPTY))).toEqual({ type: "MalformedInput" });
    expect(errorOf(planPage("\ud800" as never, blocks, [], EMPTY))).toEqual({ type: "MalformedInput" });
    expect(errorOf(copyKey("fugue.read", null as never, "public"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(copyKey("fugue.read", { slug: "\ud800" }, "public"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkPageBlocksText(null as never))).toEqual({ type: "MalformedInput" });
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
    const text = JSON.stringify(page);
    seen.calls.length = 0;
    for (const e of [
      errorOf(checkPageBlocks(page)),
      errorOf(checkPageBlocksText(text)),
      errorOf(planPage("public", text, [], EMPTY)),
      errorOf(copyKey("fugue.read", { slug }, "public")),
    ]) {
      expect(e.type).toBe("PageBlocksTooLarge");
    }
    expect(errorOf(checkPageBlocks(page)).detail).toEqual({ len: text.length });
    // Nothing over the limit crossed into WASM.
    expect(seen.calls).toEqual([]);
    // At the limit it does cross, so the watch above would see a call.
    const fits = JSON.stringify({ place: "home", blocks: [{ type: "panel", kind: "fugue.read", args: { slug: "a".repeat(max - 100) } }] });
    expect(fits.length).toBeLessThanOrEqual(max);
    checkPageBlocksText(fits);
    planPage("public", fits, [], EMPTY);
    expect(seen.calls.map((c) => c.fn)).toEqual(["check_page_blocks", "plan_page"]);
  });

  it("refuses input that can't reach Rust unchanged", () => {
    expect(errorOf(checkPageBlocks(null as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkPageBlocks("{}" as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkPageBlocks({ place: "home", blocks: [{ type: "panel", kind: "\ud800", args: {} }] } as never))).toEqual({
      type: "MalformedInput",
    });
  });
});
