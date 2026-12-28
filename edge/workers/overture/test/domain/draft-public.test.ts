// What a publish makes public, held against the draft's page (FUG-0019,
// D-463). Fugue's public answers are the only way out for a Post or a Page:
// the site, the chat, feeds and other people's agents all read them. So each
// of their fields must be a field of the draft that its page shows, or stand
// in LEFT_OUT with the reason. A new field, or a new kind of answer, fails
// here until somebody has decided which.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDraftAnswer } from "../../src/domain/draft-answer.ts";
import { draftPage } from "../../src/domain/draft-page.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { PAGE, POST, shown } from "../fixtures/draft.ts";
import { FAKE_ASSETS } from "../fixtures/site.ts";

type Schema = { readonly [k: string]: unknown };
const DIR = new URL("../../../../../crates/fugue-core/schema/", import.meta.url);
const schema = (name: string) => JSON.parse(readFileSync(new URL(`${name}.schema.json`, DIR), "utf8")) as Schema;

/** The answers that anyone can get, by schema. */
const PUBLIC = ["public_post", "public_page", "latest", "search", "featured", "poll_counts", "reaction_counts", "public_note"];
/** Every other schema of Fugue's, and why a publish shows nobody anything through it. */
const NOT_A_PUBLISH: Readonly<Record<string, string>> = {
  post: "the draft itself",
  site_page: "the draft itself",
  note: "the Owner's Notes have no draft link",
  not_found: "fixed words",
  acknowledgement: "fixed words",
  withdrawn: "fixed words",
  my_responses: "a reader's own Responses",
  response: "a reader's Response, private",
  post_index: "private storage",
  page_index: "private storage",
  fugue_config: "the deploy's settings",
  fugue_error: "refusals, to whoever sent the text",
  sorter_output: "moderation, private",
  decision: "moderation, private",
};

/** A public field that has another name in the draft. */
const FROM: Readonly<Record<string, string>> = {
  "PublicPost.slug": "Post.slug",
  "PublicPost.title": "Post.title",
  "PublicPost.summary": "Post.summary",
  "PublicPost.tags": "Post.tags",
  "PublicPost.published": "Post.published",
  "PublicPost.updated": "Post.updated",
  "PublicPost.revision": "Post.revision",
  "PublicPage.slug": "SitePage.slug",
  "PublicPage.title": "SitePage.title",
  "PublicPage.published": "SitePage.published",
  "PublicPage.updated": "SitePage.updated",
  "PublicPage.revision": "SitePage.revision",
  "PageBlock<panel>.kind": "PageItem<panel>.kind",
  "PageBlock<panel>.args": "PageItem<panel>.args",
  "LatestItem<post>.slug": "Post.slug",
  "LatestItem<post>.title": "Post.title",
  "LatestItem<post>.summary": "Post.summary",
  "SearchItem<post>.slug": "Post.slug",
  "SearchItem<post>.title": "Post.title",
  "SearchItem<post>.summary": "Post.summary",
  "PollCounts.post": "Post.slug",
  "PollCounts.poll": "Block<poll>.id",
  "ReactionCounts.post": "Post.slug",
};

const FRAME = "the site's own words, the same on every answer, from the deploy's settings";
const READERS = "what readers did after the publish";
const NOTE = "an Owner's Note, which no draft link opens";
const LEFT_OUT: Readonly<Record<string, string>> = {
  "Node<heading>.level": "the page fits headings to its own outline; the heading's words show",
  "PublicAnswer.about": FRAME,
  "PublicAnswer.source": FRAME,
  "Licence.name": FRAME,
  "Licence.notice": FRAME,
  "Licence.requests": FRAME,
  "Licence.url": FRAME,
  "PublicPost.how_to_answer": "a fixed sentence of Fugue's",
  "PublicPage.slot": "chosen when publishing, not in the draft; the question before it says what happens to the home page",
  "PageBlocks.place": "where the reader asked for the Page",
  "LatestItem<post>.feed_at": "the time of the publish; the question before it says whether the Post goes into the Feed",
  "LatestPage.cursor": "the reader's place in the list",
  "PublicPost.polls": READERS,
  "Tallies.verified": READERS,
  "Tallies.web": READERS,
  "Tallies2.verified": READERS,
  "Tallies2.web": READERS,
  "FeaturedResponse.kind": READERS,
  "FeaturedResponse.name": READERS,
  "FeaturedResponse.text": READERS,
  "FeaturedResponse.words": READERS,
  "LatestItem<featured>.id": READERS,
  "LatestItem<featured>.feed_at": READERS,
  "LatestItem<note>.id": NOTE,
  "LatestItem<note>.published": NOTE,
  "LatestItem<note>.feed_at": NOTE,
  "SearchItem<note>.id": NOTE,
  "SearchItem<note>.published": NOTE,
  "PublicNote.published": NOTE,
};

/** What `s` can be, references followed: each with the name of its type. */
function options(root: Schema, s: Schema, name: string): (readonly [Schema, string])[] {
  if (typeof s["$ref"] === "string") {
    const to = s["$ref"].split("/").at(-1) ?? "";
    return options(root, (root["$defs"] as Record<string, Schema>)[to] ?? {}, to);
  }
  const many = (s["oneOf"] ?? s["anyOf"] ?? s["allOf"]) as Schema[] | undefined;
  // Members beside the choices would be read by nobody here.
  if (many !== undefined && s["properties"] !== undefined) throw new Error(`${name} has members beside its choices: teach this test to read them`);
  return many === undefined ? [[s, name]] : many.flatMap((o) => options(root, o, name));
}

const consts = (o: Schema) => Object.entries((o["properties"] ?? {}) as Record<string, Schema>).filter(([, p]) => p["const"] !== undefined);
/** A field's name for the tables: its type's, with its kind where it has several. */
const field = (o: Schema, name: string, member: string) => `${name}${consts(o).map(([, p]) => `<${String(p["const"])}>`)[0] ?? ""}.${member}`;

/** Every field that holds a value of its own, not only other fields, under `s`. A fixed name (a `const`, such as a Block's kind) tells nothing that its writer chose. */
function values(root: Schema, s: Schema, name: string, at: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  for (const [o, type] of options(root, s, name)) {
    const members = Object.entries((o["properties"] ?? {}) as Record<string, Schema>);
    if (members.length > 0) {
      if (seen.has(field(o, type, ""))) continue;
      seen.add(field(o, type, ""));
      for (const [k, m] of members) if (m["const"] === undefined) for (const v of values(root, m, type, field(o, type, k), seen)) out.add(v);
    } else if (typeof o["items"] === "object") for (const v of values(root, o["items"] as Schema, type, at, seen)) out.add(v);
    // A map: its names, and what stands under each.
    else if (typeof o["additionalProperties"] === "object") for (const v of [at, ...values(root, o["additionalProperties"] as Schema, type, at, seen)]) out.add(v);
    else if (o["type"] !== "null") out.add(at);
  }
  return out;
}
const fieldsOf = (name: string) => ((s) => values(s, s, String(s["title"]), ""))(schema(name));

type Leaf = { readonly field: string; readonly path: readonly (string | number)[]; readonly value: unknown };
/** Each value in a document, with its field's name as `values` gives it. */
function leaves(root: Schema, s: Schema, name: string, at: string, v: unknown, path: Leaf["path"] = []): Leaf[] {
  const all = options(root, s, name).filter(([o]) => o["type"] !== "null");
  const is = v as Record<string, unknown>;
  const [o, type] = all.find(([o]) => o["properties"] === undefined || consts(o).every(([k, p]) => is[k] === p["const"])) ?? [{}, ""];
  const members = o["properties"] as Record<string, Schema> | undefined;
  if (members !== undefined) return Object.entries(is).flatMap(([k, x]) => (members[k]?.["const"] !== undefined ? [] : leaves(root, members[k] ?? {}, type, field(o, type, k), x, [...path, k])));
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(root, (o["items"] ?? {}) as Schema, type, at, x, [...path, i]));
  if (typeof v === "object" && v !== null) return Object.entries(v).map(([k, x]) => ({ field: at, path: [...path, k], value: x }));
  return [{ field: at, path, value: v }];
}

/** Another value of the same form. */
function another(v: unknown): unknown {
  if (typeof v === "number") return v + 1;
  if (typeof v === "boolean") return !v;
  const s = String(v);
  if (/^\d{4}-.*Z$/.test(s)) return s.replace(/\d(?=Z$)/, (d) => String((Number(d) + 1) % 10));
  return s.replace(/[a-z](?=[^a-z]*$)/, (c) => (c === "q" ? "z" : "q"));
}
function changed(doc: unknown, path: Leaf["path"], to: unknown): unknown {
  const copy = structuredClone(doc) as Record<string | number, unknown>;
  let o = copy;
  for (const k of path.slice(0, -1)) o = o[k] as typeof copy;
  o[path.at(-1) ?? ""] = to;
  return copy;
}

const DOCS = [["post", schema("post"), POST], ["page", schema("site_page"), PAGE]] as const;
const DRAFT = new Set(["post", "site_page"].flatMap((n) => [...fieldsOf(n)]));
const html = (kind: "post" | "page", document: unknown) => {
  const answer = { ...shown(kind, document), slug: (document as { slug: string }).slug };
  const { status, view } = draftPage(checkDraftAnswer(new TextEncoder().encode(JSON.stringify(answer))), { origin: "https://site.example", siteName: "Example Site", assets: FAKE_ASSETS });
  // Without the tags' attributes: a reader doesn't see what stands only there.
  return { status, page: renderPage(view).replace(/<(\/?\w+)[^>]*>/g, "<$1>") };
};

describe("security: nothing goes public that the draft's page doesn't show", () => {
  it("given Fugue's schemas, then each is a public answer or one that a publish shows nobody", () => {
    const all = readdirSync(DIR).map((f) => f.replace(".schema.json", ""));
    expect([...PUBLIC, ...Object.keys(NOT_A_PUBLISH)].sort()).toEqual(all.sort());
  });

  it("given every field of every public answer, then it comes from a field of the draft, or is left out for a reason", () => {
    const all = new Set(PUBLIC.flatMap((n) => [...fieldsOf(n)]));
    expect(all.size).toBeGreaterThan(50);
    const undecided = [...all].filter((f) => !DRAFT.has(f) && !DRAFT.has(FROM[f] ?? "") && LEFT_OUT[f] === undefined);
    expect(undecided).toEqual([]);
    // And no line of the tables is about a field that is gone.
    expect([...Object.keys(FROM), ...Object.keys(LEFT_OUT)].filter((f) => !all.has(f))).toEqual([]);
  });

  it.each(DOCS)("given a %s draft with every field, when any one value in it changes, then the page changes too", (kind, s, doc) => {
    const before = html(kind, doc);
    expect(before.status).toBe(200);
    const found = leaves(s, s, String(s["title"]), "", doc);
    for (const { field: f, path, value } of found.filter((l) => LEFT_OUT[l.field] === undefined)) {
      const after = html(kind, changed(doc, path, another(value)));
      expect(after.status, path.join(".")).toBe(200);
      expect(after.page, `${f} at ${path.join(".")}`).not.toBe(before.page);
    }
  });

  // From code review round 1: what stands beside words must not go with them.
  it.each(DOCS)("given a %s draft whose Texts hold only a space each, when any value left in it changes, then the page still changes", (kind, s, doc) => {
    const space = { nodes: [{ kind: "paragraph", content: [{ kind: "code", text: " " }] }] };
    const blank = JSON.parse(JSON.stringify(doc), (k, v: unknown) => (k === "text" && typeof v === "object" ? space : v)) as unknown;
    const before = html(kind, blank);
    expect(before.status).toBe(200);
    const left = leaves(s, s, String(s["title"]), "", blank).filter((l) => !l.path.includes("nodes") && LEFT_OUT[l.field] === undefined);
    for (const { field: f, path, value } of left) expect(html(kind, changed(blank, path, another(value))).page, `${f} at ${path.join(".")}`).not.toBe(before.page);
  });

  it("then the two samples hold every field of a draft between them", () => {
    const held = new Set(DOCS.flatMap(([, s, doc]) => leaves(s, s, String(s["title"]), "", doc).map((l) => l.field)));
    expect([...DRAFT].filter((f) => !held.has(f))).toEqual([]);
  });
});
