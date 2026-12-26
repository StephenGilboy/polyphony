import { describe, expect, it } from "vitest";
import { codePoints } from "../../src/domain/chat/limits.ts";
import { toolResultText } from "../../src/domain/chat/loop.ts";
import { CUT, ITEM_MIN, LEFT_OUT, shorten } from "../../src/domain/chat/shorten.ts";
// What each Motif's own core answered for invented content, a full page of it: Tonic's `respond`, Fugue's
// `latestPage`, `searchPage`, `publicPost` and `publicPage`, Repertoire's `framedLessons` and `framedLookup`.
import ANSWERS from "../fixtures/motif-answers.json" with { type: "json" };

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
    // All whole but the last one shown, which may be only its start.
    expect(kept.slice(0, -1)).toEqual(history.roles[0]?.highlights.slice(0, kept.length - 1));
    expect(first?.highlights.at(-1)).toBe(LEFT_OUT);
    expect(rest.at(-1)).toEqual(history.roles.at(-1));
  });

  it("then room that roles leave over goes to the newest first, and little of the limit is wasted", () => {
    // Alike, so each gets the same share: only what is left over can tell them apart.
    const roles = Array.from({ length: 6 }, () => role(8, 12));
    for (const limit of [4700, 6700, 8200]) {
      const out = shorten(JSON.stringify({ roles, ...frame }), limit);
      const sizes = read(out).roles.map((r) => codePoints(JSON.stringify(r)));
      expect(sizes[0]).toBeGreaterThan(sizes[5] ?? 0);
      expect(codePoints(out)).toBeGreaterThan(limit * 0.9);
    }
  });

  it("security: then whatever is shown keeps its Sources whole, at any limit, so a claim from private work never loses its attribution (D-50)", () => {
    const review_findings = Array.from({ length: 12 }, (_, i) => ({ statement: `Finding ${i}: ${"changes arrive small and explained. ".repeat(10)}`, area: "Practice", sources: [REVIEW, PUBLIC] }));
    let shown = 0;
    for (const answer of [text, JSON.stringify({ review_findings, ...frame })]) {
      for (let limit = 800; limit < codePoints(answer); limit += 97) {
        const out = JSON.parse(shorten(answer, limit)) as Record<string, unknown>;
        const check = (v: unknown): void => {
          if (v === null || typeof v !== "object") return;
          // Sources alone say nothing: a highlight whose text doesn't fit goes with them.
          if ("text" in v) expect(v.text).not.toBe(LEFT_OUT);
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
    const out = JSON.parse(shorten(JSON.stringify({ projects, ...frame }), 4000)) as { projects: { name: string; summary: string }[] };
    expect(out.projects.map((p) => p.name)).toEqual(projects.map((p) => p.name));
    expect(out.projects.at(-1)?.summary).toMatch(/^A small, careful .* \[cut\]$/);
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
    const text = `Read the notes on the tides at https://example.com/tïdes/${"a".repeat(500)} for more`;
    expect(JSON.parse(shorten(JSON.stringify({ text }), 200))).toEqual({ text: `Read the notes on the tides at${CUT}` });
  });

  it("then writing without spaces is still shown", () => {
    const out = JSON.parse(shorten(JSON.stringify({ text: "潮汐".repeat(500) }), 200)) as { text: string };
    expect(out.text).toMatch(/^(潮汐){50,}/);
  });
});

describe("given a long Post, in the shape fugue.read answers", () => {
  const LIMIT = 4000;
  type Inline = { kind: string; text?: string; content?: Inline[] };
  const words = (n: number) => "The tide turns twice a day. ".repeat(Math.ceil(n / 28)).slice(0, n);
  const plain = (text: string): Inline => ({ kind: "text", text });
  const heading = (text: string) => ({ kind: "heading", level: 2, content: [plain(text)] });
  const paragraph = (...content: Inline[]) => ({ kind: "paragraph", content });
  const post = (...blocks: unknown[][]) => JSON.stringify({ about: "Posts and notes.", licence: "CC BY-NC-SA 4.0", source: "https://forge.example.org/robin/site", body: { slug: "tides", title: "Tides", blocks: blocks.map((nodes) => ({ kind: "text", text: { nodes } })) } });
  const tideChars = (s: string) => (s.match(/The tide turns twice a day\./g) ?? []).length * 28;

  it("then a heading and one long paragraph show the paragraph for as long as there is room, as a plain cut did", () => {
    const text = post([heading("High water"), paragraph(plain(words(6000)))]);
    const out = shorten(text, LIMIT);
    expect(out).toContain("High water");
    expect(tideChars(out)).toBeGreaterThan(tideChars(text.slice(0, LIMIT)) * 0.97);
    expect(codePoints(out)).toBeGreaterThan(LIMIT * 0.95);
  });

  it("then each of several sections shows its heading and the start of its paragraph, the last included", () => {
    const text = post(...Array.from({ length: 8 }, (_, i) => [heading(`Section ${i}`), paragraph(plain(words(900)))]));
    const out = shorten(text, LIMIT);
    const { body } = JSON.parse(out) as { body: { blocks: unknown[] } };
    expect(body.blocks).toHaveLength(8);
    body.blocks.forEach((b, i) => {
      expect(JSON.stringify(b)).toContain(`Section ${i}`);
      expect(tideChars(JSON.stringify(b))).toBeGreaterThan(100);
    });
    expect(codePoints(out)).toBeGreaterThan(LIMIT * 0.9);
  });

  it("then a paragraph with a bold lead shows the text after the lead too, and so does one that is all emphasis", () => {
    const lead = { kind: "strong", content: [plain("Mind the ebb.")] };
    for (const p of [paragraph(lead, plain(words(6000))), paragraph({ kind: "strong", content: [{ kind: "emphasis", content: [plain(words(6000))] }] })]) {
      const out = shorten(post([p]), LIMIT);
      expect(tideChars(out)).toBeGreaterThan(LIMIT * 0.8);
      expect(codePoints(out)).toBeGreaterThan(LIMIT * 0.95);
    }
  });
});

describe("given the answers the Motifs' own cores give, full pages included", () => {
  const LIMIT = 4000;
  type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
  type Item = { [key: string]: Json };
  /** Where each answer keeps its list, and the short values that say which item is which. */
  const LISTS: [name: keyof typeof ANSWERS, path: string[], names: string[]][] = [
    ["tonic.work_history", ["roles"], ["organisation", "title", "start", "end"]],
    ["tonic.work_history, 40 roles", ["roles"], ["organisation", "title", "start", "end"]],
    ["tonic.skills", ["skills"], ["area"]],
    ["tonic.projects", ["projects"], ["name"]],
    ["tonic.review_findings", ["review_findings"], ["area"]],
    ["tonic.search", ["results"], ["section"]],
    ["tonic.contact", ["contact"], ["label", "url"]],
    ["fugue.latest", ["body", "items"], ["kind", "slug", "id", "title", "published"]],
    ["fugue.search", ["body", "items"], ["kind", "slug", "id", "title", "published"]],
    ["fugue.read, one long Block", ["body", "blocks"], ["kind"]],
    ["fugue.read, many Blocks", ["body", "blocks"], ["kind"]],
    ["fugue.page", ["body", "blocks"], ["kind"]],
  ];
  const listAt = (text: string, path: string[]) => path.reduce<Json>((v, k) => (v as Item)[k] as Json, JSON.parse(text) as Json) as Json[];
  const pick = (v: Json, names: string[]) => names.map((n) => (v as Item)[n]);

  /** Fails unless `out` is `whole` with values left out or cut, each marked in its place, and every `sources` whole. */
  function marked(whole: Json, out: Json): void {
    if (out === LEFT_OUT) return;
    if (typeof whole === "string" && typeof out === "string" && out !== whole) {
      expect(out.endsWith(CUT)).toBe(true);
      expect(whole.startsWith(out.slice(0, -CUT.length))).toBe(true);
    } else if (Array.isArray(whole) && Array.isArray(out)) {
      if (out.length !== whole.length || out.at(-1) === LEFT_OUT) expect(out.at(-1)).toBe(LEFT_OUT);
      out.forEach((v, i) => marked(whole[i] as Json, v));
    } else if (whole !== null && out !== null && typeof whole === "object" && typeof out === "object") {
      expect(Object.keys(out)).toEqual(Object.keys(whole));
      for (const [k, v] of Object.entries(out)) {
        if (k === "sources") expect(v).toEqual((whole as Item)[k]);
        else marked((whole as Item)[k] as Json, v);
      }
    } else expect(out).toEqual(whole);
  }

  it.each(LISTS)("then %s names every item it shows, shows no fewer than a plain cut did, and marks the rest", (name, path, names) => {
    const text = ANSWERS[name];
    const whole = listAt(text, path);
    for (const limit of [LIMIT, 2500, 6000, 9000]) {
      const out = shorten(text, limit);
      expect(codePoints(out)).toBeLessThanOrEqual(limit);
      const list = listAt(out, path);
      const shown = list.filter((v) => v !== LEFT_OUT);
      expect(shown.map((v) => pick(v, names))).toEqual(whole.slice(0, shown.length).map((v) => pick(v, names)));
      marked(JSON.parse(text) as Json, JSON.parse(out) as Json);
      // How many items a plain cut showed whole.
      let end = text.indexOf("[", text.indexOf(`"${path.at(-1)}"`));
      const plain = whole.filter((v) => (end += codePoints(JSON.stringify(v)) + 1) <= limit).length;
      expect(shown.length).toBeGreaterThanOrEqual(plain);
      if (codePoints(text) > limit) expect(codePoints(out)).toBeGreaterThan(limit * 0.85);
    }
  });

  it("then a history of ten long roles names all ten, and so do a search that matches them all, and the first gets the room that would only be scraps for each", () => {
    const named = (path: string[], name: keyof typeof ANSWERS, of: (v: Json) => Json) => listAt(shorten(ANSWERS[name], LIMIT), path).map((v) => (of(v) as Item)["organisation"]);
    const all = Array.from({ length: 10 }, (_, i) => `Example Company ${9 - i}`);
    expect(named(["roles"], "tonic.work_history", (v) => v)).toEqual(all);
    expect(named(["results"], "tonic.search", (v) => (v as Item)["item"] as Json)).toEqual(all);
    const newest = (text: string) => listAt(text, ["roles"])[0] as { summary: string; highlights: Json[] };
    const shown = newest(shorten(ANSWERS["tonic.work_history"], LIMIT));
    const original = newest(ANSWERS["tonic.work_history"]);
    expect(shown.summary).toBe(original.summary);
    expect(shown.highlights[0]).toEqual(original.highlights[0]);
  });

  it.each(["repertoire.search", "repertoire.read"] as const)("then %s keeps the plain cut: its text says how old each Lesson is, and its data doesn't (D-344)", (name) => {
    const text = ANSWERS[name];
    expect(text).toMatch(/months ago/);
    for (let limit = 1; limit < codePoints(text); limit = Math.ceil(limit * 1.2)) expect(shorten(text, limit)).toBe(Array.from(text).slice(0, limit).join("") + CUT);
    expect(shorten(text, codePoints(text))).toBe(text);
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
    const nested = (n: number): unknown => (n === 0 ? "deep words ".repeat(100_000) : { content: [nested(n - 1)] });
    const deep = `{"items":[${"[".repeat(3000)}"${"deep words ".repeat(500)}"${"]".repeat(3000)}]}`;
    const start = performance.now();
    expect(codePoints(shorten(deep, 1000))).toBeLessThanOrEqual(1000 + codePoints(CUT));
    expect(shorten(JSON.stringify(nested(40)), 1500)).toContain("deep words");
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
