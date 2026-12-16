// TON-0001 acceptance: the Profile document, its Sources and the six section
// answers (TON-0004 adds tonic.search, the seventh Tool; its own tests are in
// search.test.ts), in the story's words, using the synthetic fixture (an invented
// person).
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { agentReviewAttribution, answer, ownerAttribution, respond } from "../src/domain/answers.ts";
import { parseArgs } from "../src/domain/args.ts";
import { ANNOTATIONS, tonicManifest } from "../src/domain/manifest.ts";
import { parseProfileDocument } from "../src/domain/parse.ts";
import { profileVersionFromDigest } from "../src/domain/profile.ts";
import { currentKey, versionKey } from "../src/domain/storage-keys.ts";
import { searchIndex } from "../src/domain/search/rank.ts";
import { TONIC_TOOLS } from "../src/domain/tools.ts";
import { FRAME, PUBLIC_SOURCE, SAMPLE_JSON, VERSION, argsFor, parsed, rejection, sample, withValue, without } from "./helpers.ts";

/** The JSON body of a Tool's answer over the fixture. */
function body(tool: string, args: unknown = {}, doc = parsed().document): Record<string, unknown> {
  const r = respond(tool, args, doc, VERSION, FRAME);
  if (r.kind !== "ok") throw new Error(`not ok: ${JSON.stringify(r)}`);
  expect(r.content).toHaveLength(1);
  return JSON.parse(r.content[0]?.text ?? "") as Record<string, unknown>;
}

describe("given the synthetic sample Profile document", () => {
  it("when parsed, every section is available and its canonical bytes are returned for the shell to hash into a ProfileVersion", async () => {
    const { document, canonical } = parsed();
    expect(document.synthetic).toBe(true);
    expect(document.person.name).toBe("Robin Example");
    expect(document.roles).toHaveLength(3);
    expect(document.skills).toHaveLength(2);
    expect(document.projects).toHaveLength(1);
    expect(document.review_findings).toHaveLength(1);
    expect(document.contact).toHaveLength(1);
    expect(canonical.length).toBeGreaterThan(0);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", canonical));
    const version = profileVersionFromDigest(digest);
    expect(version).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(versionKey(version ?? "")).not.toBeNull();
  });

  it("when its keys are in a different order or it has different white space, its canonical bytes are identical", () => {
    const reorder = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reorder);
      if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)]));
      return v;
    };
    const a = parsed(SAMPLE_JSON).canonical;
    const b = parsed(JSON.stringify(reorder(sample()))).canonical;
    const c = parsed(`\n\t ${JSON.stringify(sample(), null, 7)} \r\n`).canonical;
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it("when its canonical bytes are parsed again, the same canonical bytes are returned", () => {
    const first = parsed().canonical;
    const again = parsed(new TextDecoder().decode(first)).canonical;
    expect(again).toEqual(first);
  });
});

describe("given a document with a field the schema does not name, at any depth", () => {
  it.each([
    [["nickname"]],
    [["person", "nickname"]],
    [["person", "headline", "note"]],
    [["roles", 0, "manager"]],
    [["roles", 1, "highlights", 0, "sources", 0, "link"]],
    [["roles", 0, "sources", 0, "link", "title"]],
    [["skills", 0, "level"]],
    [["projects", 0, "client"]],
    [["review_findings", 0, "reviewer"]],
    [["contact", 0, "kind"]],
  ])("when parsed at %j, it is rejected naming the field's path", (path) => {
    const doc = withValue(path, "x");
    const error = rejection(doc);
    expect(error.rule).toBe("unknown_field");
    expect(error.path).toBe(path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? p : `.${p}`)).join(""));
  });
});

describe("given a role whose end month is before its start month", () => {
  it("when parsed, it is rejected", () => {
    const error = rejection(withValue(["roles", 0, "end"], "2019-03"));
    expect(error).toMatchObject({ path: "roles[0].end", rule: "end_before_start" });
    expect(parseProfileDocument(JSON.stringify(withValue(["roles", 0, "end"], "2019-04"))).ok).toBe(true);
  });
});

describe("given an item with no source", () => {
  it.each([
    [["person", "headline"]],
    [["person", "summary"]],
    [["roles", 0]],
    [["roles", 0, "highlights", 0]],
    [["projects", 0]],
    [["skills", 0]],
    [["review_findings", 0]],
  ])("when %j has an empty source list, the document is rejected naming the item", (path) => {
    const error = rejection(withValue([...path, "sources"], []));
    expect(error.rule).toBe("no_source");
    expect(error.path).toBe(path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? p : `.${p}`)).join(""));
  });

  it("when an item has no sources field at all, it is rejected naming the field", () => {
    expect(rejection(without(["roles", 0, "sources"]))).toMatchObject({ path: "roles[0].sources", rule: "missing_field" });
  });
});

describe("given a role, project or skill group whose only source is the Owner's statement", () => {
  it.each([[["roles", 0]], [["projects", 0]], [["skills", 1]]])("when %j is parsed, it is rejected: it also needs a public source", (path) => {
    const error = rejection(withValue([...path, "sources"], [{ kind: "owner" }]));
    expect(error.rule).toBe("needs_public_source");
  });

  it("an agent review alone is not enough either, and a public source with it is", () => {
    expect(rejection(withValue(["skills", 0, "sources"], [{ kind: "agent_review", reviewed: "code", month: "2026-01" }])).rule).toBe(
      "needs_public_source",
    );
    expect(parseProfileDocument(JSON.stringify(withValue(["skills", 0, "sources"], [{ kind: "owner" }, PUBLIC_SOURCE]))).ok).toBe(true);
  });
});

describe("given each kind of source", () => {
  it("a public source is an https link", () => {
    expect(rejection(withValue(["roles", 0, "sources", 0], { kind: "public" })).rule).toBe("missing_field");
    expect(rejection(withValue(["roles", 0, "sources", 0, "link", "url"], "http://profiles.example.com/robin")).rule).toBe("not_https");
  });

  it("an agent-review source has a month and a short description of the kind of work reviewed, and no link", () => {
    const at = ["roles", 1, "highlights", 0, "sources", 0];
    expect(rejection(without([...at, "month"])).rule).toBe("missing_field");
    expect(rejection(without([...at, "reviewed"])).rule).toBe("missing_field");
    expect(rejection(withValue([...at, "month"], "2026-13")).rule).toBe("bad_month");
    expect(rejection(withValue([...at, "reviewed"], "x".repeat(101))).rule).toBe("too_long");
    expect(rejection(withValue([...at, "link"], PUBLIC_SOURCE.link))).toMatchObject({ rule: "unknown_field", path: "roles[1].highlights[0].sources[0].link" });
  });

  it("an owner source has nothing else", () => {
    const error = rejection(withValue(["person", "summary", "sources", 0], { kind: "owner", reviewed: "x" }));
    expect(error).toMatchObject({ rule: "unknown_field", path: "person.summary.sources[0].reviewed" });
  });

  it("an unknown source kind is rejected", () => {
    expect(rejection(withValue(["person", "summary", "sources", 0], { kind: "self" })).rule).toBe("unknown_kind");
  });
});

describe("given a review finding with a source that is not an agent review", () => {
  it.each([[PUBLIC_SOURCE], [{ kind: "owner" }]])("when the document is parsed with %j, it is rejected", (source) => {
    const doc = withValue(["review_findings", 0, "sources", 1], source);
    expect(rejection(doc)).toMatchObject({ rule: "not_agent_review", path: "review_findings[0].sources[1].kind" });
  });
});

describe("given a link whose label says nothing about where it goes (D-121)", () => {
  it.each([
    ["", "empty"],
    ["here", "vague_link_text"],
    ["Click HERE", "vague_link_text"],
    ["read more", "vague_link_text"],
    ["\u201chere\u201d", "vague_link_text"],
    ["https://forge.example.org/robin", "vague_link_text"],
    ["forge.example.org/robin", "vague_link_text"],
    ["Forge.Example.org", "vague_link_text"],
  ])("when the label is %j, the document is rejected (%s)", (label, rule) => {
    expect(rejection(withValue(["person", "links", 0, "label"], label))).toMatchObject({ rule, path: "person.links[0].label" });
  });
});

describe("given a parsed document, when any Tool answers", () => {
  it("each item carries its sources, with the fixed attributions naming the configured Owner", () => {
    const profile = body("tonic.profile")["profile"] as Record<string, { sources: unknown[] }>;
    expect(profile["headline"]?.sources).toEqual([
      PUBLIC_SOURCE,
      { kind: "owner", attribution: "Robin Example's own statement" },
    ]);
    const roles = body("tonic.work_history")["roles"] as { highlights: { sources: unknown[] }[]; sources: unknown[] }[];
    expect(roles[0]?.highlights[0]?.sources).toEqual([
      {
        kind: "agent_review",
        reviewed: "test suites in private repositories",
        month: "2026-10",
        attribution: "agent reviews of Robin Example's private work have demonstrated this",
      },
      { kind: "owner", attribution: "Robin Example's own statement" },
    ]);
    for (const tool of ["tonic.skills", "tonic.projects", "tonic.review_findings"]) {
      const [list] = Object.values(body(tool)) as { sources: unknown[] }[][];
      for (const item of list ?? []) expect(item.sources.length).toBeGreaterThan(0);
    }
  });

  it("the attributions are the story's sentences with the Owner's configured display name", () => {
    expect(agentReviewAttribution("Sam Sample")).toBe("agent reviews of Sam Sample's private work have demonstrated this");
    expect(ownerAttribution("Sam Sample")).toBe("Sam Sample's own statement");
  });
});

describe("given a parsed document, when tonic.profile is answered", () => {
  it("the answer holds the name, headline, summary, region and links, plus the version and as-of date", () => {
    const b = body("tonic.profile");
    const p = b["profile"] as Record<string, unknown>;
    expect(Object.keys(p)).toEqual(["name", "headline", "summary", "region", "links"]);
    expect(p["name"]).toBe("Robin Example");
    expect(p["region"]).toBe("Somewhere in Exampleland");
    expect(p["links"]).toEqual((sample()["person"] as Record<string, unknown>)["links"]);
    expect(b["version"]).toBe(VERSION);
    expect(b["as_of"]).toBe("2026-11-30");
  });

  it("leaves region out when the document has none", () => {
    const doc = parsed(without(["person", "region"])).document;
    expect(Object.keys(body("tonic.profile", {}, doc)["profile"] as object)).toEqual(["name", "headline", "summary", "links"]);
  });
});

describe("given a parsed document, when tonic.work_history is answered", () => {
  const titles = (args: unknown, doc = parsed().document): unknown[] =>
    (body("tonic.work_history", args, doc)["roles"] as { title: string }[]).map((r) => r.title);

  it("roles come newest first, an ongoing role first of all", () => {
    expect(titles({})).toEqual(["Staff engineer", "Senior engineer", "Engineer"]);
  });

  it("ties on end month are broken by start month, then document order", () => {
    const doc = sample();
    const roles = doc["roles"] as Record<string, unknown>[];
    roles.push({ ...roles[0], title: "Same dates, later in the document" });
    roles.push({ ...roles[0], title: "Later start", start: "2020-01" });
    expect(titles({}, parsed(doc).document)).toEqual(["Staff engineer", "Later start", "Senior engineer", "Same dates, later in the document", "Engineer"]);
  });

  it("since_year leaves out roles that ended before that year", () => {
    expect(titles({ since_year: 2020 })).toEqual(["Staff engineer", "Senior engineer"]);
    expect(titles({ since_year: 2022 })).toEqual(["Staff engineer", "Senior engineer"]);
    expect(titles({ since_year: 2023 })).toEqual(["Staff engineer"]);
    expect(titles({ since_year: 2019 })).toEqual(["Staff engineer", "Senior engineer", "Engineer"]);
  });
});

describe("given a parsed document, when tonic.skills is answered with an area", () => {
  it("only that area's group is returned, matching case-insensitively", () => {
    const groups = body("tonic.skills", { area: "accessibility" })["skills"] as { area: string }[];
    expect(groups.map((g) => g.area)).toEqual(["Accessibility"]);
  });

  it("an unknown area returns an empty list rather than an error", () => {
    expect(body("tonic.skills", { area: "Juggling" })["skills"]).toEqual([]);
  });

  it("with no area, every group is returned", () => {
    expect((body("tonic.skills")["skills"] as unknown[]).length).toBe(2);
  });
});

describe("given a parsed document, when tonic.projects, tonic.review_findings or tonic.contact is answered", () => {
  it("the section is returned as published, with the fixed attributions on its sources", () => {
    const published = sample();
    expect(body("tonic.contact")["contact"]).toEqual(published["contact"]);
    expect(body("tonic.projects")["projects"]).toEqual(published["projects"]);
    const findings = published["review_findings"] as { sources: Record<string, unknown>[] }[];
    for (const f of findings) for (const s of f.sources) s["attribution"] = agentReviewAttribution("Robin Example");
    expect(body("tonic.review_findings")["review_findings"]).toEqual(findings);
  });
});

describe("every answer", () => {
  it.each(TONIC_TOOLS.map((t) => [t]))("%s renders as one text block holding JSON of the section, version, as_of, about and source, and nothing else", (tool) => {
    const r = respond(tool, argsFor(tool), parsed().document, VERSION, FRAME);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.content).toEqual([{ type: "text", text: expect.any(String) }]);
    const b = JSON.parse(r.content[0]?.text ?? "") as Record<string, unknown>;
    const section = tool === "tonic.search" ? "results" : tool.slice("tonic.".length).replace("work_history", "roles");
    expect(Object.keys(b)).toEqual([section, "version", "as_of", "about", "source"]);
    expect(b["about"]).toBe(FRAME.about);
    expect(b["source"]).toBe(FRAME.source);
  });

  it("is the same for answer() on already-parsed arguments", () => {
    const args = parseArgs("tonic.contact", {});
    if (!args.ok) throw new Error("refused");
    const doc = parsed().document;
    expect(answer(args.value, doc, VERSION, FRAME, searchIndex(doc))).toEqual(respond("tonic.contact", {}, doc, VERSION, FRAME));
  });
});

describe("the Tool manifest", () => {
  it("is built in the domain from code: seven Tools named tonic.<tool>, each requiring tonic:read, each with a closed input schema and read-only annotations", () => {
    const m = tonicManifest(CONTRACT_VERSION);
    expect(m.motif).toBe("tonic");
    // TON-0007's Owner Tools follow them, under tonic:write (test/owner.test.ts).
    const read = m.tools.filter((t) => t.required_scope !== "tonic:write");
    expect(read.map((t) => t.name)).toEqual([
      "tonic.profile",
      "tonic.work_history",
      "tonic.skills",
      "tonic.projects",
      "tonic.review_findings",
      "tonic.contact",
      "tonic.search",
    ]);
    for (const t of read) {
      expect(t.required_scope).toBe("tonic:read");
      expect(t.input_schema["type"]).toBe("object");
      expect(t.input_schema["additionalProperties"]).toBe(false);
      expect(t.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    expect(ANNOTATIONS.readOnlyHint).toBe(true);
  });

  it("tonic.search requires tonic:read with input schema { query: string }, query required, 1 to 200 characters, no other property", () => {
    const spec = tonicManifest(CONTRACT_VERSION).tools.find((t) => t.name === "tonic.search");
    expect(spec?.required_scope).toBe("tonic:read");
    expect(spec?.input_schema).toEqual({
      type: "object",
      properties: { query: { type: "string", minLength: 1, maxLength: 200 } },
      required: ["query"],
      additionalProperties: false,
    });
  });

  it("is accepted by Counterpoint", () => {
    const r = parseManifest(JSON.stringify(tonicManifest(CONTRACT_VERSION)));
    expect(r.ok).toBe(true);
  });

  it.each([
    ["tonic.profile", {}, true],
    ["tonic.profile", { x: 1 }, false],
    ["tonic.work_history", {}, true],
    ["tonic.work_history", { since_year: 2020 }, true],
    ["tonic.work_history", { since_year: 1900 }, true],
    ["tonic.work_history", { since_year: 2100 }, true],
    ["tonic.work_history", { since_year: 1899 }, false],
    ["tonic.work_history", { since_year: 2101 }, false],
    ["tonic.work_history", { since_year: 2020.5 }, false],
    ["tonic.work_history", { since_year: "2020" }, false],
    ["tonic.skills", { area: "Rust" }, true],
    ["tonic.skills", { area: "x".repeat(60) }, true],
    ["tonic.skills", { area: "x".repeat(61) }, false],
    ["tonic.skills", { area: 3 }, false],
    ["tonic.contact", {}, true],
    ["tonic.search", { query: "Rust" }, true],
    ["tonic.search", { query: "x".repeat(200) }, true],
    ["tonic.search", { query: "x".repeat(201) }, false],
    ["tonic.search", { query: "" }, false],
    ["tonic.search", { query: 3 }, false],
    ["tonic.search", {}, false],
    ["tonic.search", { query: "Rust", area: "Languages" }, false],
  ])("its input schema and parseArgs agree on %s %j", (tool, args, ok) => {
    const spec = tonicManifest(CONTRACT_VERSION).tools.find((t) => t.name === tool);
    const props = (spec?.input_schema["properties"] ?? {}) as Record<string, { type: string; minimum?: number; maximum?: number; minLength?: number; maxLength?: number }>;
    const required = (spec?.input_schema["required"] ?? []) as string[];
    const bySchema = required.every((k) => k in args) && Object.entries(args).every(([k, v]) => {
      const p = props[k];
      if (p === undefined) return false;
      if (p.type === "integer") return Number.isInteger(v) && v >= (p.minimum ?? -Infinity) && v <= (p.maximum ?? Infinity);
      return typeof v === "string" && [...v].length >= (p.minLength ?? 0) && [...v].length <= (p.maxLength ?? Infinity);
    });
    expect(bySchema).toBe(ok);
    expect(parseArgs(tool, args).ok).toBe(ok);
  });
});

describe("the KV key layout", () => {
  it("is defined once: the current pointer and one key per Profile version", () => {
    expect(currentKey()).toBe("profile/current");
    expect(versionKey(VERSION)).toBe(`profile/version/${VERSION}`);
    expect(versionKey("../current")).toBeNull();
    expect(versionKey(`${VERSION}x`)).toBeNull();
    expect(versionKey("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB")).toBeNull();
  });

  it("a ProfileVersion is the base64url of a 32-byte digest", () => {
    expect(profileVersionFromDigest(new Uint8Array(32))).toBe(VERSION);
    expect(profileVersionFromDigest(new Uint8Array(32).fill(255))).toBe(`${"_".repeat(42)}8`);
    expect(profileVersionFromDigest(new Uint8Array(31))).toBeNull();
  });
});
