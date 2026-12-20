// OVT-0006 PR 2: the chat's answer renderer (public/connect/assets/chat.js),
// imported in Node. parseAnswer is the pure step from a model's text to a
// node description; build is the thin DOM step, run here against a fake
// document that records every property set and refuses every HTML sink.
// The security lines are tested here; the real browser proof (CSP, Trusted
// Types) is chat.spec.ts, held by FU-769.
import { describe, expect, it } from "vitest";
import { build, cleanText, linkAllowed, parseAnswer } from "../../public/connect/assets/chat.js";
import { hostileStrings } from "../domain/generate.ts";

type Places = Parameters<typeof parseAnswer>[1];
type Blocks = ReturnType<typeof parseAnswer>;
type Inline = Extract<Blocks[number], { kind: "para" }>["inlines"][number];

const SITE = "https://owner.example";
const PLACES: Places = [
  { origin: SITE, prefix: null },
  { origin: "https://github.com", prefix: "/someone" },
  { origin: "https://docs.example", prefix: "/guide/" },
];

function inlinesOf(blocks: Blocks): Inline[] {
  return blocks.flatMap((b) => (b.kind === "para" ? b.inlines : b.kind === "list" ? b.items.flat() : [{ kind: "code" as const, text: b.text }]));
}
const links = (blocks: Blocks) => inlinesOf(blocks).filter((n): n is Extract<Inline, { kind: "link" }> => n.kind === "link");
function textOf(blocks: Blocks): string {
  return inlinesOf(blocks)
    .map((n) => (n.kind === "link" ? n.label + (n.host === null ? "" : ` (${n.host})`) : n.text))
    .join("");
}

// ---- A fake document: every element is a Proxy that records each property
// set and throws on anything but textContent; HTML sinks throw too.
const SINKS = ["innerHTML", "outerHTML", "insertAdjacentHTML", "srcdoc", "setHTMLUnsafe", "createContextualFragment"];
interface FakeEl {
  tag: string;
  attrs: Map<string, string>;
  children: (FakeEl | FakeText)[];
  text: string | null;
}
interface FakeText {
  tag: "#text";
  text: string;
}
function fakeDocument() {
  const sets: string[] = [];
  const tags: string[] = [];
  const element = (tag: string): FakeEl & Record<string, unknown> => {
    const el: FakeEl = { tag, attrs: new Map(), children: [], text: null };
    const api = {
      append: (...nodes: (FakeEl | FakeText)[]) => void el.children.push(...nodes),
      setAttribute: (k: string, v: string) => void el.attrs.set(k, v),
    };
    return new Proxy(el as FakeEl & Record<string, unknown>, {
      get(target, p) {
        if (typeof p === "string" && SINKS.includes(p)) throw new Error(`HTML sink read: ${p}`);
        if (p === "textContent") return target.text;
        if (p in api) return api[p as keyof typeof api];
        return Reflect.get(target, p);
      },
      set(target, p, v) {
        sets.push(String(p));
        if (p !== "textContent") throw new Error(`property set: ${String(p)}`);
        target.text = String(v);
        return true;
      },
    });
  };
  const doc = {
    createElement(tag: string) {
      tags.push(tag);
      return element(tag);
    },
    createTextNode: (text: string): FakeText => ({ tag: "#text", text }),
    createDocumentFragment: () => element("#fragment"),
    write() {
      throw new Error("document.write");
    },
  };
  return { doc, sets, tags };
}
function flat(node: FakeEl | FakeText): (FakeEl | FakeText)[] {
  return node.tag === "#text" ? [node] : [node, ...(node as FakeEl).children.flatMap(flat)];
}
function rendered(text: string, places: Places = PLACES) {
  const { doc, sets, tags } = fakeDocument();
  const root = build(doc as never, parseAnswer(text, places)) as unknown as FakeEl;
  const nodes = flat(root);
  const visible = nodes.map((n) => (n.tag === "#text" ? n.text : ((n as FakeEl).text ?? ""))).join("");
  return { root, nodes, sets, tags, visible, anchors: nodes.filter((n): n is FakeEl => n.tag === "a") };
}

/** An independent oracle for D-375: segment-wise prefix match on the parsed URL. */
function oracleAllows(href: string, places: Places): boolean {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  return places.some((p) => {
    if (new URL(p.origin).origin !== u.origin) return false;
    if (p.prefix === null) return true;
    const want = p.prefix.split("/");
    const trailing = want[want.length - 1] === "";
    if (trailing) want.pop();
    const got = u.pathname.split("/");
    if (got.length < want.length + (trailing ? 1 : 0)) return false;
    return want.every((seg, i) => got[i] === seg);
  });
}

describe("given an answer with Markdown (acceptance 4)", () => {
  it("then paragraphs, lists, code and emphasis become their blocks and inlines", () => {
    const blocks = parseAnswer("Hello **there** and *you*.\n\n- one\n- `two`\n\n1. first\n2. second\n\n```\nlet x = 1;\n```", PLACES);
    expect(blocks).toEqual([
      { kind: "para", inlines: [{ kind: "text", text: "Hello " }, { kind: "strong", text: "there" }, { kind: "text", text: " and " }, { kind: "em", text: "you" }, { kind: "text", text: "." }] },
      { kind: "list", ordered: false, items: [[{ kind: "text", text: "one" }], [{ kind: "code", text: "two" }]] },
      { kind: "list", ordered: true, items: [[{ kind: "text", text: "first" }], [{ kind: "text", text: "second" }]] },
      { kind: "code", text: "let x = 1;" },
    ]);
  });

  it("then a heading shows as a bold paragraph", () => {
    expect(parseAnswer("## Projects", PLACES)).toEqual([{ kind: "para", inlines: [{ kind: "strong", text: "Projects" }] }]);
  });

  it("then a code block left open while streaming holds the rest of the answer", () => {
    expect(parseAnswer("Look:\n```\n<b>x</b>", PLACES)).toEqual([
      { kind: "para", inlines: [{ kind: "text", text: "Look:" }] },
      { kind: "code", text: "<b>x</b>" },
    ]);
  });

  it("then a link to a configured place is live and a bare site URL is live", () => {
    const found = links(parseAnswer("See [my repos](https://github.com/someone/polyphony) and https://owner.example/connect.", PLACES));
    expect(found).toEqual([
      { kind: "link", href: "https://github.com/someone/polyphony", label: "my repos", host: "github.com" },
      { kind: "link", href: "https://owner.example/connect", label: "https://owner.example/connect", host: null },
    ]);
  });
});

describe("security: given model output with HTML, script, an image, an iframe or a javascript: or data: link (security 1)", () => {
  const hostile = [
    '<script>alert(1)</script><img src=x onerror=alert(1)><iframe src="https://evil.example"></iframe>',
    "[click](javascript:alert(1)) [data](data:text/html,<script>alert(1)</script>) [vb](vbscript:x)",
    "<a href=\"https://evil.example\">real looking</a> <svg onload=alert(1)>",
    "[x](JAVASCRIPT:alert(1)) [y](  javascript:x) [z](//owner.example/x)",
  ];
  it.each(hostile)("then %s is plain text with no live link and nothing loads", (text) => {
    const r = rendered(text);
    expect(r.anchors).toEqual([]);
    expect(new Set(r.tags)).toEqual(new Set(["p"]));
    expect(r.visible).toBe(cleanText(text).trim());
  });

  it("then build uses only createElement from a fixed tag list, text nodes and textContent", () => {
    const r = rendered("**b** *i* `c`\n\n- [a](https://owner.example/x)\n\n1. n\n\n```\ncode\n```");
    expect(new Set(r.tags).size).toBeGreaterThan(0);
    for (const t of r.tags) expect(["#fragment", "p", "ul", "ol", "li", "pre", "code", "em", "strong", "a"]).toContain(t);
    expect(new Set(r.sets)).toEqual(new Set(["textContent"]));
    for (const n of r.nodes) if (n.tag !== "#text") for (const k of (n as FakeEl).attrs.keys()) expect(["href", "rel", "referrerpolicy"]).toContain(k);
    for (const a of r.anchors) {
      expect(a.attrs.get("rel")).toBe("noopener noreferrer nofollow");
      expect(a.attrs.get("referrerpolicy")).toBe("no-referrer");
    }
    for (const n of r.nodes) if (n.tag !== "a" && n.tag !== "#text") expect((n as FakeEl).attrs.has("href")).toBe(false);
  });
});

describe("security: given model output with a link to a host not on the allowlist, or a look-alike host (security 2)", () => {
  const notAllowed = [
    "https://evil.example/",
    "https://owner.example.evil.example/",
    "https://owner.example@evil.example/",
    "https://evil.example/?u=https://owner.example/",
    "https://ówner.example/",
    "https://xn--wner-5qa.example/",
    "https://owner.example:8443/",
    "http://owner.example/",
    "https://user@owner.example/x",
    "https://user:pw@owner.example/x",
    "https://raw.github.com/someone",
  ];
  it.each(notAllowed)("then %s shows as text", (url) => {
    for (const text of [url, `[here](${url})`]) {
      const r = rendered(text);
      expect(r.anchors, text).toEqual([]);
      expect(r.visible).toContain(url.replace(/\/$/u, ""));
    }
  });
});

describe("security: given model output with bidirectional-override or zero-width characters (security 3)", () => {
  it("then bidi controls are shown as their code point and invisible characters are removed", () => {
    expect(cleanText("a\u202Eb\u2066c\u200Fd\u061Ce")).toBe("a[U+202E]b[U+2066]c[U+200F]d[U+061C]e");
    expect(cleanText("a\u200Bb\u200Cc\u200Dd\u2060e\uFEFFf\u00ADg")).toBe("abcdefg");
  });

  it("then text can't disguise a link: a URL holding a bidi control or an invisible character is text", () => {
    for (const text of ["https://owner.example/\u202Egnp.exe", "[x](https://owner.example/\u2066a)", "https://owner.ex\u200Bample/"]) {
      const r = rendered(text);
      expect(r.anchors, JSON.stringify(text)).toEqual([]);
      expect(r.visible).toBe(cleanText(text));
    }
  });

  it("then every other default-ignorable character is removed too (PR 2 review note 2)", () => {
    const hidden = ["\u2061", "\u2062", "\u2064", "\u180E", "\u3164", "\uFE00", "\uFE0F", "\u{E0041}", "\u{E007F}", "\u034F", "\u115F"];
    for (const c of hidden) expect(cleanText(`a${c}b`), c.codePointAt(0)?.toString(16)).toBe("ab");
    for (const c of hidden) expect(rendered(`https://owner.example/a${c}b`).anchors, c.codePointAt(0)?.toString(16)).toEqual([]);
  });

  it("then a label holding a bidi control shows it visibly", () => {
    const r = rendered("[\u202Eevil](https://owner.example/x)");
    expect(r.anchors[0]?.text).toBe("[U+202E]evil");
  });
});

describe("security: given model output with a Markdown image (security 6)", () => {
  it.each(["![x](https://owner.example/a.png)", "![x](https://evil.example/?q=secret)", "![](https://github.com/someone/a.png)", '![x](https://owner.example/a.png "a title")'])(
    "then nothing is fetched and %s shows as text",
    (text) => {
      const r = rendered(text);
      expect(r.tags).not.toContain("img");
      expect(r.anchors).toEqual([]);
      expect(r.visible).toBe(text);
    },
  );
});

describe("security: given a live link whose label is a different URL or host (security 7)", () => {
  it("then the real host shows beside it", () => {
    const r = rendered("[https://bank.example/login](https://owner.example/x) and [docs](https://docs.example/guide/a)");
    expect(r.visible).toBe("https://bank.example/login (owner.example) and docs (docs.example)");
  });

  it("then a label that is its own URL shows no host", () => {
    expect(rendered("[https://owner.example/x](https://owner.example/x)").visible).toBe("https://owner.example/x");
    expect(rendered("[HTTPS://Owner.Example/y](https://owner.example/x)").visible).toBe("HTTPS://Owner.Example/y");
  });

  it("then a URL whose apparent host isn't the real one shows the real host, bare or as a label (PR 2 review note 1)", () => {
    const bare = rendered("https://owner.example\\.evil.com/");
    expect(bare.anchors).toHaveLength(1);
    expect(bare.visible).toBe("https://owner.example\\.evil.com/ (owner.example)");
    expect(rendered("[https://owner.example\\.evil.com/](https://owner.example\\.evil.com/)").visible).toBe("https://owner.example\\.evil.com/ (owner.example)");
    expect(rendered("https://owner.example:443/a").visible).toBe("https://owner.example:443/a (owner.example)");
  });
});

describe("security: given a configured link https://github.com/someone (security 8)", () => {
  it.each([
    ["https://github.com/someone", true],
    ["https://github.com/someone/polyphony", true],
    ["https://github.com/someone-else", false],
    ["https://github.com/someone/../elsewhere", false],
    ["https://github.com/someone/%2e%2e/elsewhere", false],
    ["https://github.com/someone%2Fx", false],
    ["https://github.com/", false],
    ["https://github.com/Someone", false],
    ["https://docs.example/guide/", true],
    ["https://docs.example/guide/page", true],
    ["https://docs.example/guide", false],
    ["https://docs.example/guidebook", false],
    ["https://owner.example/anything/at/all", true],
  ])("then %s is live: %s", (url, live) => {
    expect(rendered(`[x](${url})`).anchors.length).toBe(live ? 1 : 0);
    expect(linkAllowed(new URL(url), PLACES)).toBe(live);
  });

  it.each([
    ["https://root.example/", true],
    ["https://root.example", true],
    ["https://root.example/anything", false],
    ["https://root.example/?q=1", true],
    ["https://code.example/a", true],
    ["https://code.example/a/", true],
    ["https://code.example/a/b", true],
    ["https://code.example/ab", false],
    ["https://code.example/a%2Fb", false],
  ])("security: given a foreign root as an exact place and /a as a prefix (FU-784), then %s is live: %s", (url, live) => {
    const places: Places = [
      { origin: SITE, prefix: null },
      { origin: "https://root.example", prefix: "/", exact: true },
      { origin: "https://code.example", prefix: "/a" },
    ];
    expect(linkAllowed(new URL(url), places)).toBe(live);
  });

  it("then a place without exact (an older page's attribute) is still a prefix place", () => {
    const old = JSON.parse('[{"origin":"https://code.example","prefix":"/a/"}]') as Places;
    expect(linkAllowed(new URL("https://code.example/a/b"), old)).toBe(true);
    expect(linkAllowed(new URL("https://code.example/ab"), old)).toBe(false);
  });

  it("security: then a place whose prefix is empty (only slashes once stripped) allows no link on its origin (FU-784, round 1)", () => {
    const empty = JSON.parse('[{"origin":"https://root.example","prefix":""}]') as Places;
    for (const url of ["https://root.example/", "https://root.example/anything", "https://root.example//"]) expect(linkAllowed(new URL(url), empty)).toBe(false);
  });

  it("then with no places, nothing is live", () => {
    expect(rendered("https://owner.example/ [a](https://owner.example/)", []).anchors).toEqual([]);
  });
});

describe("given a long run of unclosed link or image openers (PR 2 review note 4)", () => {
  it.each(["[", "![", "[a](", "https://"])("then parsing 40,000 characters of %s stays linear", (run) => {
    const time = (n: number) => {
      const text = run.repeat(Math.ceil(n / run.length));
      const t0 = performance.now();
      parseAnswer(text, PLACES);
      return performance.now() - t0;
    };
    // Linear means four times the text takes about four times as long (4 to
    // 5.5 measured); a quadratic regex takes sixteen (15.5 measured). The two
    // sizes are timed in turn, up to nine rounds, keeping the best of each,
    // so a busy runner slows both alike; a fixed millisecond bound measured
    // the runner instead (FU-801).
    time(1000);
    let small = Infinity;
    let large = Infinity;
    for (let i = 0; i < 9 && !(large / small < 10); i++) {
      small = Math.min(small, time(10_000));
      large = Math.min(large, time(40_000));
    }
    expect(large / small).toBeLessThan(10);
  });
});

describe("property: given any string and any set of places", () => {
  const URLS = [
    "https://owner.example/",
    "https://owner.example/a/b",
    "https://github.com/someone",
    "https://github.com/someone/x",
    "https://github.com/someone-else",
    "https://github.com/someone/../x",
    "https://github.com/someone/%2e%2e/x",
    "https://docs.example/guide",
    "https://docs.example/guide/x",
    "https://evil.example/",
    "http://owner.example/",
    "https://u@owner.example/",
    "javascript:alert(1)",
    "https://owner.example\u202E/",
    "https://owner.ex\u200Bample/",
  ];
  const PIECES = ["[", "](", ")", "![", "**", "*", "_", "`", "\n", "\n\n", "- ", "1. ", "```", " ", "<b>", "&amp;", "a", "Z", "\u202E", "\u2066", "\u200B", "\uFEFF", "\u00AD", ...URLS];
  const PLACE_SETS: Places[] = [[], PLACES, [PLACES[1]!], [{ origin: "https://docs.example", prefix: "/" }], [PLACES[0]!, PLACES[2]!]];
  function cases(count: number, seed: number): string[] {
    let s = seed >>> 0;
    const next = () => (s = (s * 1664525 + 1013904223) >>> 0);
    return [
      ...hostileStrings(200, seed),
      ...Array.from({ length: count }, () => Array.from({ length: 1 + (next() % 16) }, () => PIECES[next() % PIECES.length]).join("")),
    ];
  }
  const REMOVED = /[\u200B-\u200D\u2060\uFEFF\u00AD]/u;
  const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u;

  it("then no node is a link unless it is https and matches a place by D-375's rule", () => {
    for (const places of PLACE_SETS)
      for (const text of cases(1500, 0xc4a7)) {
        for (const l of links(parseAnswer(text, places))) expect(oracleAllows(l.href, places), `${JSON.stringify(text)} -> ${l.href}`).toBe(true);
      }
  });

  it("then no node holds a removed character and every bidi control shows as its [U+....] form", () => {
    for (const text of cases(1500, 0xb1d1)) {
      const blocks = parseAnswer(text, PLACES);
      const all = textOf(blocks) + links(blocks).map((l) => l.href).join("");
      expect(REMOVED.test(all), JSON.stringify(text)).toBe(false);
      expect(BIDI.test(all), JSON.stringify(text)).toBe(false);
      const shown = (cleanText(text).match(/\[U\+[0-9A-F]{4}\]/gu) ?? []).length;
      expect((all.match(/\[U\+[0-9A-F]{4}\]/gu) ?? []).length, JSON.stringify(text)).toBeGreaterThanOrEqual(shown);
    }
  });

  it("then the text of a plain answer (no Markdown) holds every visible character of it", () => {
    let s = 0x7e57;
    const next = () => (s = (s * 1664525 + 1013904223) >>> 0);
    const PLAIN = ["a", "Z", "é", "漢", "😀", " ", "\n", ".", ",", "<", ">", "&", '"', "'", "=", "/", ":", "\u202E", "\u200B", "\u00AD", "https://evil.example/x"];
    for (let i = 0; i < 1500; i++) {
      const text = Array.from({ length: 1 + (next() % 20) }, () => PLAIN[next() % PLAIN.length]).join("");
      const r = rendered(text);
      expect(r.visible.replace(/\s/gu, ""), JSON.stringify(text)).toBe(cleanText(text).replace(/\s/gu, ""));
    }
  });
});
