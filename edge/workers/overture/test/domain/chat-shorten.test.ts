import { describe, expect, it } from "vitest";
import { codePoints } from "../../src/domain/chat/limits.ts";
import { toolResultText } from "../../src/domain/chat/loop.ts";
import { CUT, ITEM_MIN, LEFT_OUT, shorten } from "../../src/domain/chat/shorten.ts";

const REVIEW = { kind: "agent_review", reviewed: "test suites in private repositories", month: "2026-10", attribution: "agent reviews of Robin Example's private work have demonstrated this" };
const PUBLIC = { kind: "public", link: { label: "Robin's professional profile", url: "https://profiles.example.com/robin-example" } };
const highlight = (n: number) => ({ text: `Highlight ${n}: moved a nightly job to an event queue, so that the shop's orders arrive within a minute`, sources: [n % 2 === 0 ? REVIEW : PUBLIC] });

/** A role as tonic.work_history renders it, with `highlights` highlights. */
function role(n: number, highlights: number) {
  return { organisation: `Example Company ${n}`, title: `Engineer, grade ${n}`, start: `20${10 + n}-01`, end: `20${11 + n}-01`, summary: `Built the order pipeline of invented shop ${n}.`, highlights: Array.from({ length: highlights }, (_, i) => highlight(i)), skills: ["Go", "PostgreSQL"], sources: [PUBLIC] };
}
const frame = { version: "v".repeat(43), as_of: "2026-11-30", about: "Everything here names its source.", source: "https://forge.example.org/robin/site" };
/** Newest first: long new roles, short old ones, as a real history has. */
const history = { roles: [role(8, 12), role(7, 6), role(6, 6), role(5, 4), role(4, 3), role(3, 0)], ...frame };

type Shortened = { roles: (Partial<ReturnType<typeof role>> | string)[]; as_of: string };
const read = (text: string): Shortened => JSON.parse(text) as Shortened;

describe("given a work history longer than the chat's limit", () => {
  const LIMIT = 4000;
  const text = JSON.stringify(history);
  const seen = toolResultText(JSON.stringify({ content: [{ type: "text", text }] }), LIMIT);

  it("then the model sees every role's organisation, title, dates and summary, the oldest included", () => {
    expect(codePoints(text)).toBeGreaterThan(LIMIT * 1.5);
    const facts = (r: object | string) => {
      const { organisation, title, start, end, summary } = r as ReturnType<typeof role>;
      return { organisation, title, start, end, summary };
    };
    expect(read(seen).roles.map(facts)).toEqual(history.roles.map(facts));
    expect(read(seen).as_of).toBe("2026-11-30");
  });

  it("then a long role loses its last highlights, says so, and a short one is whole", () => {
    const [first, ...rest] = read(seen).roles as ReturnType<typeof role>[];
    const kept = first?.highlights.slice(0, -1) ?? [];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).toEqual(history.roles[0]?.highlights.slice(0, kept.length));
    expect(first?.highlights.at(-1)).toBe(LEFT_OUT);
    expect(rest.at(-1)).toEqual(history.roles.at(-1));
  });

  it("then room a role leaves over goes to the newest roles first, and little of the limit is wasted", () => {
    const kept = (read(seen).roles as ReturnType<typeof role>[]).map((r) => r.highlights.length);
    expect(kept[0]).toBeGreaterThanOrEqual(Math.max(...kept));
    expect(codePoints(seen)).toBeGreaterThan(LIMIT * 0.9);
  });

  it("security: then whatever is shown keeps its Sources whole, at any limit, so a claim from private work never loses its attribution (D-50)", () => {
    const review_findings = Array.from({ length: 12 }, (_, i) => ({ statement: `Finding ${i}: ${"changes arrive small and explained. ".repeat(10)}`, area: "Practice", sources: [REVIEW, PUBLIC] }));
    let shown = 0;
    for (const answer of [text, JSON.stringify({ review_findings, ...frame })]) {
      for (let limit = 800; limit < codePoints(answer); limit += 97) {
        const out = JSON.parse(shorten(answer, limit)) as Record<string, unknown>;
        const check = (v: unknown): void => {
          if (v === null || typeof v !== "object") return;
          if ("text" in v || "statement" in v || "organisation" in v) {
            shown++;
            expect([[REVIEW], [PUBLIC], [REVIEW, PUBLIC]]).toContainEqual((v as { sources?: unknown }).sources);
          }
          for (const x of Object.values(v)) check(x);
        };
        check(out);
      }
    }
    expect(shown).toBeGreaterThan(500);
  });
});

describe("given other long answers", () => {
  it("then every project in a list stays too", () => {
    const projects = Array.from({ length: 9 }, (_, i) => ({ name: `Project ${i}`, summary: "A small, careful web service. ".repeat(12), links: [PUBLIC.link], skills: ["Rust"], sources: [PUBLIC] }));
    const out = JSON.parse(shorten(JSON.stringify({ projects, ...frame }), 3600)) as { projects: { name: string; summary: string }[] };
    expect(out.projects.map((p) => p.name)).toEqual(projects.map((p) => p.name));
    for (const p of out.projects) expect(p.summary.endsWith(CUT)).toBe(true);
  });

  it("then a long post shows how each of its Blocks starts, its last included", () => {
    const blocks = Array.from({ length: 10 }, (_, i) => ({ kind: "text", text: `Paragraph ${i}. ${"The tide turns twice a day. ".repeat(40)}` }));
    const out = JSON.parse(shorten(JSON.stringify({ about: "Posts.", body: { slug: "tides", title: "Tides", blocks } }), 4000)) as { body: { title: string; blocks: { text: string }[] } };
    expect(out.body.title).toBe("Tides");
    expect(out.body.blocks.map((b) => b.text.slice(0, 12))).toEqual(blocks.map((b) => b.text.slice(0, 12)));
  });

  it("then a list with too many items to show each usefully keeps its first ones and marks the end", () => {
    const items = Array.from({ length: 100 }, (_, i) => ({ id: i, text: "word ".repeat(80) }));
    const out = JSON.parse(shorten(JSON.stringify({ items }), 4000)) as { items: ({ id: number } | string)[] };
    const kept = out.items.slice(0, -1) as { id: number }[];
    expect(out.items.at(-1)).toBe(LEFT_OUT);
    expect(kept.map((v) => v.id)).toEqual(kept.map((_, i) => i));
    expect(kept.length).toBeGreaterThan(10);
    for (const v of kept) expect(codePoints(JSON.stringify(v))).toBeGreaterThan(ITEM_MIN * 0.9);
  });

  it("then a link that doesn't fit is left out whole, never cut into another link", () => {
    const url = `https://example.com/${"a".repeat(500)}`;
    expect(JSON.parse(shorten(JSON.stringify({ items: [{ label: "Notes", url }] }), 200))).toEqual({ items: [{ label: "Notes", url: LEFT_OUT }] });
  });
});

describe("given any Tool result", () => {
  it("then one within the limit isn't touched, and one that fits without its spaces loses only those", () => {
    const pretty = JSON.stringify(history, null, 2);
    expect(shorten(pretty, codePoints(pretty))).toBe(pretty);
    expect(shorten(pretty, codePoints(JSON.stringify(history)))).toBe(JSON.stringify(history));
  });

  it("then text that isn't a JSON list or object keeps its start, marked", () => {
    for (const text of ["plain words ".repeat(50), JSON.stringify("x".repeat(300)), `{"broken": ${"1".repeat(300)}`]) expect(shorten(text, 100)).toBe(text.slice(0, 100) + CUT);
  });

  it("security: then the result is never longer than the limit, or a plain cut's length, whatever the limit and the shape (security 19)", () => {
    const shapes: unknown[] = [
      history,
      [history, history],
      { a: "😀\"\\\n\u0001 ".repeat(200), b: [["x y ".repeat(200)], [1, 2, 3]], c: null },
      Array.from({ length: 400 }, (_, i) => i),
      Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`key ${i}`, "some words ".repeat(5)])),
      { ["k".repeat(3000)]: 1 },
      { items: [{ list: ["one long entry ".repeat(300)] }] },
      { text: "\u0958 e\u0301 ".repeat(300) },
      { "__proto__x": 1, items: [JSON.parse(`{"__proto__": "${"p q ".repeat(300)}"}`) as unknown] },
    ];
    for (const shape of shapes) {
      const text = JSON.stringify(shape);
      for (let limit = 1; limit < 5000; limit = Math.ceil(limit * 1.13)) {
        const out = shorten(text, limit);
        expect(out).toBe(out.normalize("NFC"));
        expect(codePoints(out)).toBeLessThanOrEqual(limit + codePoints(CUT));
        if (out.endsWith(CUT)) continue;
        expect(codePoints(out)).toBeLessThanOrEqual(limit);
        expect(() => JSON.parse(out) as unknown).not.toThrow();
      }
    }
  });

  it("security: then an answer nested without end is still shortened, and quickly", () => {
    const deep = `{"items":[${"[".repeat(3000)}"${"deep words ".repeat(500)}"${"]".repeat(3000)}]}`;
    const start = performance.now();
    expect(codePoints(shorten(deep, 1000))).toBeLessThanOrEqual(1000 + codePoints(CUT));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
