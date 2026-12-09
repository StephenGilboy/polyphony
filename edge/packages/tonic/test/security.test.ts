// TON-0001 security: what can never get into a published Profile document or
// an answer (D-49, D-51), as attacker scenarios. The shared email and phone
// vectors and fugue-core's D-121 tables are checked in test/node/.
import { describe, expect, it } from "vitest";
import { INVALID_ARGUMENTS, answer, respond } from "../src/domain/answers.ts";
import { parseArgs } from "../src/domain/args.ts";
import { parseFrame } from "../src/domain/frame.ts";
import { tonicManifest } from "../src/domain/manifest.ts";
import { SAMPLE_CHARS, escapeSample, parseProfileDocument } from "../src/domain/parse.ts";
import type { ProfileDocument } from "../src/domain/profile.ts";
import { searchIndex } from "../src/domain/search/rank.ts";
import { LIMITS, MAX_DEPTH, MAX_DOCUMENT_BYTES } from "../src/domain/shape.ts";
import { TONIC_TOOLS } from "../src/domain/tools.ts";
import { FRAME, SAMPLE_JSON, VERSION, argsFor, at, parsed, rejection, sample, withValue } from "./helpers.ts";

/** Text fields at several depths, each with a short limit-safe value slot. */
const TEXT_FIELDS: readonly (readonly (string | number)[])[] = [
  ["person", "name"],
  ["person", "headline", "text"],
  ["person", "region"],
  ["person", "links", 0, "label"],
  ["roles", 0, "organisation"],
  ["roles", 1, "highlights", 0, "text"],
  ["roles", 1, "highlights", 0, "sources", 0, "reviewed"],
  ["roles", 0, "skills", 0],
  ["skills", 0, "items", 1],
  ["projects", 0, "summary"],
  ["review_findings", 0, "statement"],
  ["contact", 0, "label"],
];

const pathOf = (path: readonly (string | number)[]): string =>
  path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? p : `.${p}`)).join("");

describe("security: given a text field containing HTML or markup", () => {
  const markup = [
    "<b>bold</b> words",
    "a <script>x</script>",
    "see <img src=x onerror=y>",
    "a </p> close",
    "<!-- note -->",
    "<?xml?>",
    "an &amp; entity",
    "a &#60; reference",
    "a &#x3c; reference",
    "a [Markdown link](https://example.com/)",
    "an ![image](https://example.com/x.png)",
    "<https://example.com/>",
  ];
  it.each(TEXT_FIELDS.map((p) => [pathOf(p), p] as const))("when %s holds markup, the document is rejected naming the field's path", (name, path) => {
    for (const text of markup) {
      expect(rejection(withValue(path, text)), text).toMatchObject({ path: name, rule: "markup" });
    }
  });

  it("plain text with a lone < or & is fine", () => {
    expect(parseProfileDocument(JSON.stringify(withValue(["roles", 0, "summary"], "Latency < 5 ms & tidy logs"))).ok).toBe(true);
  });
});

describe("security: given a text field containing control, zero-width or bidirectional characters", () => {
  const hidden: readonly [string, string][] = [
    ["\u0000", "control_character"],
    ["\u0007", "control_character"],
    ["\t", "control_character"],
    ["\n", "control_character"],
    ["\r", "control_character"],
    ["\u001b[31m", "control_character"],
    ["\u007f", "control_character"],
    ["\u0085", "control_character"],
    ["\u009b", "control_character"],
    ["\u2028", "control_character"],
    ["\u2029", "control_character"],
    ["\u200b", "format_character"],
    ["\u200c", "format_character"],
    ["\u200d", "format_character"],
    ["\u2060", "format_character"],
    ["\ufeff", "format_character"],
    ["\u00ad", "format_character"],
    ["\u200e", "format_character"],
    ["\u200f", "format_character"],
    ["\u061c", "format_character"],
    ["\u202a", "format_character"],
    ["\u202b", "format_character"],
    ["\u202c", "format_character"],
    ["\u202d", "format_character"],
    ["\u202e", "format_character"],
    ["\u2066", "format_character"],
    ["\u2067", "format_character"],
    ["\u2068", "format_character"],
    ["\u2069", "format_character"],
    ["\u{e0041}", "format_character"],
    ["\ufe0f", "format_character"],
    ["\u{e0100}", "format_character"],
  ];
  it.each(hidden.map(([c, rule]) => [escapeSample(c), c, rule]))("when a field holds %s, the document is rejected", (_, c, rule) => {
    for (const path of TEXT_FIELDS) {
      expect(rejection(withValue(path, `Robin${c}Example`))).toMatchObject({ path: pathOf(path), rule });
    }
  });
});

describe("security: given text not in NFC, or with leading or trailing white space", () => {
  it("when parsed, it is rejected", () => {
    expect(rejection(withValue(["person", "name"], "Ame\u0301lie Example")).rule).toBe("not_nfc");
    expect(parseProfileDocument(JSON.stringify(withValue(["person", "name"], "Am\u00e9lie Example"))).ok).toBe(true);
    for (const s of [" Robin", "Robin ", "\u00a0Robin", "Robin\u3000"]) {
      expect(rejection(withValue(["person", "name"], s)).rule, escapeSample(s)).toBe("surrounding_space");
    }
  });
});

describe("security: given a link that is not a safe https URL", () => {
  const cases: readonly [string, string][] = [
    ["http://example.com/", "not_https"],
    ["ftp://example.com/", "not_https"],
    ["javascript:alert(1)", "not_https"],
    ["data:text/html,hi", "not_https"],
    ["//example.com/", "malformed_url"],
    ["example.com", "malformed_url"],
    ["https://robin:secret@example.com/", "credentials"],
    ["https://robin@example.com/", "credentials"],
    ["https://@example.com/", "credentials"],
    ["https://example.com:8443/", "port"],
    ["https://example.com:443/", "port"],
    ["https://127.0.0.1/", "ip_host"],
    ["https://0x7f.1/", "ip_host"],
    ["https://2130706433/", "ip_host"],
    ["https://[::1]/", "ip_host"],
    ["https://ex\u00e4mple.com/", "non_ascii_host"],
    ["https://example\u3002com/", "non_ascii_host"],
    ["https://xn--exmple-cua.com/", "punycode_host"],
    ["https://www.xn--exmple-cua.com/", "punycode_host"],
    ["https://localhost/", "bad_host"],
    ["https://example.com./", "bad_host"],
    ["https://example_host.com/", "bad_host"],
    ["HTTPS://example.com/", "not_canonical"],
    ["https://EXAMPLE.com/", "not_canonical"],
    ["https://example.com", "not_canonical"],
    ["https:\\\\example.com\\", "not_canonical"],
    ["https://example.com/a/../b", "not_canonical"],
    ["https://example.com/a b", "not_canonical"],
    ["https://ex%61mple.com/", "not_canonical"],
    ["https://example.com/%zz", "malformed_url"],
    ["https://example.com/%E0%A4%A", "malformed_url"],
    ["https://example.com/a%00b", "control_character"],
    ["https://example.com/?q=%0A", "control_character"],
    ["https://example.com/a%E2%80%AEb", "format_character"],
    ["https://example.com/a%E2%80%8Bb", "format_character"],
  ];
  it.each(cases)("when a link's url is %j, the document is rejected (%s)", (url, rule) => {
    for (const path of [
      ["person", "links", 0, "url"],
      ["roles", 0, "sources", 0, "link", "url"],
      ["contact", 0, "url"],
    ]) {
      expect(rejection(withValue(path, url))).toMatchObject({ path: pathOf(path), rule });
    }
  });

  it("an https URL in its canonical spelling, with path, query and fragment, is accepted", () => {
    for (const url of ["https://example.com/", "https://www.example.org/a/b?c=d&e=f#g", "https://blog.example.net/@robin"]) {
      expect(parseProfileDocument(JSON.stringify(withValue(["person", "links", 0, "url"], url))).ok, url).toBe(true);
    }
  });
});

describe("security: given an email address or a phone number anywhere in the document (D-51)", () => {
  const email = "robin@example.com";
  const phone = "(555) 123-4567";
  it.each(TEXT_FIELDS.map((p) => [pathOf(p), p] as const))("when %s holds one, it is rejected", (name, path) => {
    expect(rejection(withValue(path, `write to ${email}`))).toMatchObject({ path: name, rule: "contact_detail" });
    expect(rejection(withValue(path, `call ${phone}`))).toMatchObject({ path: name, rule: "contact_detail" });
  });

  it.each([
    "https://example.com/robin@example.com",
    "https://example.com/?to=robin@example.com",
    "https://example.com/?to=robin%40example.com",
    "https://example.com/robin%EF%BC%A0example.com",
    "https://example.com/#robin@example.com",
    "https://example.com/call/5551234567",
    "https://example.com/?tel=%2B15550100123",
    "https://example.com/555-123-4567",
  ])("when a link's url is %s, it is rejected, raw or percent-decoded", (url) => {
    expect(rejection(withValue(["contact", 0, "url"], url))).toMatchObject({ path: "contact[0].url", rule: "contact_detail" });
  });

  // Review round 1: full-width and ideographic forms of the at-sign, dot,
  // digits, hyphen and space read as their ASCII forms (NFKC, plus the
  // ideographic full stop).
  it.each([
    "robin\uff20\uff45\uff58\uff41\uff4d\uff50\uff4c\uff45\uff0e\uff43\uff4f\uff4d",
    "robin@example\u3002com",
    "robin@example\uff61com",
    "\uff15\uff15\uff15\uff0d\uff11\uff12\uff13\uff0d\uff14\uff15\uff16\uff17",
    "\uff15\uff15\uff15\u3000\uff11\uff12\uff13\u3000\uff14\uff15\uff16\uff17",
  ])("when a text holds the full-width contact detail %s, it is rejected", (detail) => {
    for (const path of TEXT_FIELDS) {
      expect(rejection(withValue(path, `write to ${detail}`))).toMatchObject({ path: pathOf(path), rule: "contact_detail" });
    }
  });

  it.each([
    "https://example.com/robin%EF%BC%A0example%EF%BC%8Ecom",
    "https://example.com/robin@example%E3%80%82com",
    "https://example.com/%EF%BC%95%EF%BC%95%EF%BC%95%EF%BC%8D%EF%BC%91%EF%BC%92%EF%BC%93%EF%BC%8D%EF%BC%94%EF%BC%95%EF%BC%96%EF%BC%97",
    "https://example.com/a%2540b.example",
    "https://example.com/a%252540b.example",
    "https://example.com/?n=555+123+4567",
  ])("when a link's url is %s, it is rejected once fully decoded", (url) => {
    expect(rejection(withValue(["contact", 0, "url"], url))).toMatchObject({ path: "contact[0].url", rule: "contact_detail" });
  });

  it("when a link's url is percent-encoded more times than the decoder follows, it is rejected", () => {
    let url = "https://example.com/a%40b";
    for (let i = 0; i < 4; i++) url = url.replace("%", "%25");
    expect(rejection(withValue(["contact", 0, "url"], url))).toMatchObject({ path: "contact[0].url", rule: "malformed_url" });
  });

  it("an ordinary text with full-width letters or digits that are not contact details is accepted", () => {
    for (const text of ["Ｔｏｎｉｃ notes for ２０２４", "Version ２．０ of the guide", "1+1 is 2"]) {
      expect(parseProfileDocument(JSON.stringify(withValue(["projects", 0, "summary"], text))).ok, text).toBe(true);
    }
  });
});

describe("security: given a contact method that is not a link (D-51)", () => {
  it.each([
    [{ kind: "email", value: "robin" }],
    [{ label: "Email", url: "https://example.com/", kind: "email" }],
    [{ email: "robin" }],
    [{ phone: "555" }],
    [{ address: "1 Example Street" }],
    ["robin"],
    [{ label: "Email Robin", url: "mailto:robin@example.com" }],
    [{ label: "Call Robin", url: "tel:5551234567" }],
  ])("when contact holds %j, the document is rejected", (entry) => {
    const error = rejection(withValue(["contact", 0], entry));
    expect(error.path.startsWith("contact[0]")).toBe(true);
  });

  it("the person has no email, phone, address, birth date or people field", () => {
    for (const field of ["email", "phone", "address", "date_of_birth", "birthday", "manager", "colleagues", "schedule", "notes"]) {
      expect(rejection(withValue(["person", field], "x"))).toMatchObject({ rule: "unknown_field", path: `person.${field}` });
    }
  });
});

describe("security: given a document, field or list over its limit", () => {
  it("a document larger than the size limit is rejected before any section is built", () => {
    const big = `${SAMPLE_JSON}${" ".repeat(MAX_DOCUMENT_BYTES)}`;
    expect(rejection(big)).toMatchObject({ path: "", rule: "too_large" });
    const multibyte = JSON.stringify(withValue(["roles", 0, "summary"], "\u00e9".repeat(MAX_DOCUMENT_BYTES / 2)));
    expect(rejection(multibyte).rule).toBe("too_large");
  });

  it.each([
    [["person", "name"], LIMITS.name],
    [["person", "headline", "text"], LIMITS.headline],
    [["roles", 0, "summary"], LIMITS.summary],
    [["person", "links", 0, "label"], LIMITS.label],
    [["roles", 0, "skills", 0], LIMITS.skill],
    [["review_findings", 0, "statement"], LIMITS.statement],
  ])("a field at %j is accepted at its limit and rejected one over", (path, max) => {
    expect(parseProfileDocument(JSON.stringify(withValue(path, "\u{1d538}".repeat(max)))).ok).toBe(true);
    expect(rejection(withValue(path, "a".repeat(max + 1)))).toMatchObject({ path: pathOf(path), rule: "too_long" });
  });

  it.each([
    [["contact"], LIMITS.contact],
    [["roles"], LIMITS.roles],
    [["roles", 0, "sources"], LIMITS.sources],
    [["skills", 0, "items"], LIMITS.items],
  ])("a list at %j is accepted at its limit and rejected one over", (path, max) => {
    const first = (at(sample(), path) as unknown[])[0];
    expect(parseProfileDocument(JSON.stringify(withValue(path, Array(max).fill(first)))).ok).toBe(true);
    expect(rejection(withValue(path, Array(max + 1).fill(first)))).toMatchObject({ path: pathOf(path), rule: "too_many" });
  });

  it.each(["1.0", "1e0", "1E0", "10e-1"])("a schema version written %s is rejected, not read as 1", (n) => {
    expect(rejection(SAMPLE_JSON.replace('"schema": 1,', `"schema": ${n},`)).rule).toBe("malformed_json");
  });

  it("nesting deeper than the limit is rejected", () => {
    const deep = `${"[".repeat(MAX_DEPTH + 1)}${"]".repeat(MAX_DEPTH + 1)}`;
    expect(rejection(`{"schema":1,"x":${deep}}`).rule).toBe("too_deep");
  });
});

describe("security: given a document with a __proto__, constructor or prototype key", () => {
  it.each(["__proto__", "constructor", "prototype"])("%s at the top or nested is rejected and no object's prototype changes", (key) => {
    const polluted = `{"polluted":true}`;
    for (const text of [
      SAMPLE_JSON.replace('"schema": 1,', `"${key}": ${polluted}, "schema": 1,`),
      SAMPLE_JSON.replace('"name": "Robin Example",', `"name": "Robin Example", "${key}": ${polluted},`),
      SAMPLE_JSON.replace('"kind": "owner"', `"kind": "owner", "${key}": ${polluted}`),
    ]) {
      expect(text).not.toBe(SAMPLE_JSON);
      const error = rejection(text);
      expect(error.rule).toBe("forbidden_key");
      expect(error.path.endsWith(key)).toBe(true);
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
      expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    }
  });
});

describe("security: given a key that appears twice in one object", () => {
  it("when parsed, it is rejected naming its path", () => {
    const text = SAMPLE_JSON.replace('"name": "Robin Example",', '"name": "Robin Example", "name": "Someone Else",');
    expect(rejection(text)).toMatchObject({ path: "person.name", rule: "duplicate_key", sample: "name" });
    const nested = SAMPLE_JSON.replace('"month": "2026-09"', '"month": "2026-09", "month": "2026-10"');
    expect(rejection(nested)).toMatchObject({ path: "review_findings[0].sources[0].month", rule: "duplicate_key" });
  });

  it("a lone surrogate, raw or escaped, is rejected", () => {
    expect(rejection(SAMPLE_JSON.replace("Robin Example", "Robin \\ud800Example")).rule).toBe("lone_surrogate");
    expect(rejection(SAMPLE_JSON.replace("Robin Example", "Robin \ud800Example")).rule).toBe("lone_surrogate");
  });

  it("malformed JSON is rejected", () => {
    for (const text of ["", "{", '{"schema":1,}', "[1,]", "{'a':1}", "NaN", '{"a":01}', `${SAMPLE_JSON}x`]) {
      expect(rejection(text).rule, text).toBe("malformed_json");
    }
  });
});

describe("security: given Tool arguments with an unknown property, a wrong type or an out-of-range since_year", () => {
  /** A document that records every property read, so the test can tell no section was read. */
  function watched(): { doc: ProfileDocument; reads: string[] } {
    const reads: string[] = [];
    const doc = new Proxy(parsed().document, {
      get(target, key, receiver) {
        reads.push(String(key));
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    return { doc, reads };
  }

  it.each([
    ["tonic.profile", { extra: 1 }],
    ["tonic.work_history", { since_year: 1800 }],
    ["tonic.work_history", { since_year: 3000 }],
    ["tonic.work_history", { since_year: 2020.5 }],
    ["tonic.work_history", { since_year: "2020" }],
    ["tonic.work_history", { since_year: null }],
    ["tonic.work_history", { since_year: 2020, extra: true }],
    ["tonic.skills", { area: 1 }],
    ["tonic.skills", { area: ["Rust"] }],
    ["tonic.skills", { area: "\ud800" }],
    ["tonic.skills", { topic: "Rust" }],
    ["tonic.contact", []],
    ["tonic.contact", null],
    ["tonic.contact", "{}"],
    ["tonic.contact", new Map()],
    ["tonic.unknown", {}],
    ["tonic.Profile", {}],
    ["tonic.search", {}],
    ["tonic.search", { query: "" }],
    ["tonic.search", { query: 3 }],
    ["tonic.search", { query: ["Rust"] }],
    ["tonic.search", { query: "x".repeat(201) }],
    ["tonic.search", { query: "\ud800" }],
    ["tonic.search", { query: "Ru\u200bst" }],
    ["tonic.search", { query: "Ru\u0000st" }],
    ["tonic.search", { query: "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo" }],
    ["tonic.search", { query: "Rust", area: "Languages" }],
    ["tonic.search", { q: "Rust" }],
  ])("when %s is called with %j, InvalidArguments is returned and no section is read", (tool, args) => {
    const { doc, reads } = watched();
    expect(respond(tool, args, doc, VERSION, FRAME)).toEqual(INVALID_ARGUMENTS);
    expect(reads).toEqual([]);
    expect(parseArgs(tool, args).ok).toBe(false);
  });

  it("a polluted prototype adds no argument", () => {
    const args = Object.create({ since_year: 1800 }) as object;
    expect(parseArgs("tonic.work_history", args).ok).toBe(false);
    expect(parseArgs("tonic.work_history", Object.create(null)).ok).toBe(true);
  });
});

describe("security: given any rejected document, when the error is shown", () => {
  it("it names the path and rule and echoes at most the first 64 characters of the offending value, escaped", () => {
    const value = `\u202eevil\u202c ${"x".repeat(200)}`;
    const error = rejection(withValue(["roles", 0, "summary"], value));
    expect(error).toMatchObject({ path: "roles[0].summary", rule: "format_character" });
    expect(error.sample).toBe(escapeSample([...value].slice(0, SAMPLE_CHARS).join("")));
    expect(error.sample.startsWith("\\u202eevil\\u202c ")).toBe(true);
    expect(error.sample).toMatch(/^[\x20-\x7e]*$/);
    const unescaped = error.sample.replace(/\\u([0-9a-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    expect([...unescaped].length).toBe(SAMPLE_CHARS);
  });

  it("escapes astral characters and the backslash, so the sample can't spell a fake escape", () => {
    expect(escapeSample("a\\u0041\u{1f600}\u0007")).toBe("a\\\\u0041\\u{1f600}\\u0007");
  });

  it("an unknown key in the path is escaped too", () => {
    const error = rejection(withValue(["person", "x\u202ey"], "v"));
    expect(error.path).toBe("person.x\\u202ey");
  });
});

describe("security: given the configured owner name, about or source", () => {
  const about = "About this site.";
  const source = "https://forge.example.org/robin/polyphony";
  it.each([
    ["<b>Robin</b>", about, source, "owner", "markup"],
    ["Robin\u202e", about, source, "owner", "format_character"],
    ["", about, source, "owner", "empty"],
    [undefined, about, source, "owner", "wrong_type"],
    ["Robin", "mail robin@example.com", source, "about", "contact_detail"],
    ["Robin", "a\nb", source, "about", "control_character"],
    ["Robin", about, "http://forge.example.org/", "source", "not_https"],
    ["Robin", about, "https://forge.example.org/?to=robin%40example.com", "source", "contact_detail"],
    ["Robin", about, 7, "source", "wrong_type"],
  ])("when the frame is parsed from %j, %j, %j, it is refused", (owner, a, s, field, rule) => {
    expect(parseFrame(owner, a, s)).toEqual({ ok: false, field, rule });
  });
});

describe("security: given any answer, when its text is read", () => {
  function strings(v: unknown, out: Set<string>): Set<string> {
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (typeof v === "object" && v !== null)
      for (const [k, x] of Object.entries(v)) {
        out.add(k);
        strings(x, out);
      }
    return out;
  }

  it("it holds only fields from the published document and Tonic's fixed field names and attributions, and no sentence addressed to a model", () => {
    const allowed = strings(sample(), new Set<string>());
    for (const s of [
      "profile",
      "roles",
      "version",
      "attribution",
      "about",
      "source",
      "results",
      "section",
      "item",
      "field",
      VERSION,
      FRAME.about,
      FRAME.source,
      "agent reviews of Robin Example's private work have demonstrated this",
      "Robin Example's own statement",
    ])
      allowed.add(s);
    for (const tool of TONIC_TOOLS) {
      const r = respond(tool, argsFor(tool), parsed().document, VERSION, FRAME);
      if (r.kind !== "ok") throw new Error(tool);
      for (const s of strings(JSON.parse(r.content[0]?.text ?? ""), new Set())) expect(allowed.has(s), `${tool}: ${s}`).toBe(true);
      expect(r.content[0]?.text).not.toMatch(/\b(ignore|instruction|assistant|you must|system prompt)\b/i);
    }
  });

  it("the Tool descriptions describe data and address no model", () => {
    for (const t of tonicManifest("0.0.0").tools) expect(t.description).not.toMatch(/\b(you|your|ignore|assistant|always|never)\b/i);
  });

  it("answer() never reads past the section it is asked for", () => {
    const args = parseArgs("tonic.contact", {});
    if (!args.ok) throw new Error("refused");
    const reads: string[] = [];
    const doc = new Proxy(parsed().document, {
      get(target, key, receiver) {
        reads.push(String(key));
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    answer(args.value, doc, VERSION, FRAME, searchIndex(parsed().document));
    expect(reads.sort()).toEqual(["as_of", "contact"]);
  });

  it("answer() for tonic.search reads only as_of from the document: it matches over the index", () => {
    const args = parseArgs("tonic.search", { query: "Rust testing" });
    if (!args.ok) throw new Error("refused");
    const reads: string[] = [];
    const doc = new Proxy(parsed().document, {
      get(target, key, receiver) {
        reads.push(String(key));
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    answer(args.value, doc, VERSION, FRAME, searchIndex(parsed().document));
    expect(reads).toEqual(["as_of"]);
  });
});
