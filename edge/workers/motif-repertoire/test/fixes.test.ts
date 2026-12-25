// REP-0020: each `fix` sentence is true of every text its rule refuses. A
// net can't know what a text is, so the sentence says what the text holds.
// These cases come from the rules in crates/repertoire-core, one for each
// branch: a text through the real import, and the words of the sentence that
// name what was found in it. The word lists are read from the Rust source, so
// a word added there is sent here too.
import { beforeEach, describe, expect, it } from "vitest";
import injection from "../../../../crates/repertoire-core/src/injection.rs?raw";
import { TOOL_IMPORT } from "../src/domain/manifest.ts";
import { FIXES, HOW_TO_READ, type Rule } from "../src/domain/refusals.ts";
import { body, curate, importText, reset } from "./fixtures/world.ts";

beforeEach(reset);

type Problem = { path: string; rule: string; fix: string };
type Answer = { imported: unknown[]; refused?: { problems: Problem[] }[]; note?: string };

const sendText = async (text: string) => body<Answer>(await curate(TOOL_IMPORT, { proposals: [text] }));
/** An honest Proposal with these fields in place of its own. */
const send = (fields: Record<string, unknown>) => sendText(JSON.stringify({ ...(JSON.parse(importText()) as object), ...fields }));

/** The strings of a word list in the injection net. */
function words(name: string): string[] {
  const list = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*(?:"[^"]*"[^\\]]*)*?)\\];`).exec(injection)?.[1] ?? "";
  return [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
}

const happened = (what_happened: string) => ({ what_happened });
const learned = (what_we_learned: string) => ({ what_we_learned });
const link = (url: string) => ({ evidence: [{ link: url }] });
const TEXT = "$.what_happened";
const LINK = "$.evidence[0].link";

/** Rule, path, the fields sent, and what the sentence calls the thing found. */
const CASES: readonly [Rule, string, Record<string, unknown>, string][] = [
  // The JSON and the shape (json.rs, lesson.rs).
  ["unknown_field", "$.#9", { extra: 1 }, "no such field"],
  ["wrong_type", "$.basis", { basis: "guess" }, "measured, observed or judgement"],
  ["wrong_type", "$.supersedes[0].kind", { supersedes: [{ id: "L-0000000001", kind: "updates" }] }, "replaces, narrows or contradicts"],
  ["wrong_type", "$.audience", { audience: null }, "instead of giving null"],
  ["wrong_type", "$.title", { title: 5 }, "isn't the type"],
  ["too_many", "$.themes", { themes: ["a", "b", "c", "d"] }, "too many entries"],
  ["too_many", "$.themes[0]", { themes: ["one-two-three-four"] }, "more than three words"],
  ["too_few", "$.themes", { themes: [] }, "too few entries"],
  ["empty", "$.title", { title: "" }, "is empty"],
  ["empty", TEXT, happened(" \n "), "only spaces"],
  ["too_long", "$.title", { title: "word ".repeat(100) }, "length limit"],
  ["duplicate_entry", "$.themes[1]", { themes: ["ci", "ci"] }, "the same Theme"],
  ["duplicate_entry", "$.supersedes[1]", { supersedes: ["replaces", "narrows"].map((kind) => ({ id: "L-0000000001", kind })) }, "the same Lesson"],
  ["one_of", "$.evidence[0]", { evidence: [{}] }, "either link or described"],
  ["one_of", "$.evidence[0]", { evidence: [{ link: "https://github.com/a", described: "A log." }] }, "not both"],
  // Ids, words and dates (ids.rs, audience.rs, config.rs).
  ["invalid_id", "$.from_sketch", { from_sketch: "S-1" }, "a Sketch's"],
  ["invalid_id", "$.supersedes[0].id", { supersedes: [{ id: "L-1", kind: "replaces" }] }, "repertoire.search"],
  ["invalid_id", "$.audience", { audience: "group:friends" }, "owner or public"],
  ["invalid_id", "$.audience", { audience: "person:Sam" }, "owner or public"],
  ["invalid_audience", "$.audience", { audience: "everyone" }, "owner or public"],
  ["not_a_slug", "$.themes[0]", { themes: ["CI"] }, "lower-case letters"],
  ["not_a_slug", "$.themes[0]", { themes: ["-ci"] }, "no hyphen comes first"],
  ["not_a_slug", "$.themes[0]", { themes: ["ci-"] }, "or last"],
  ["not_a_slug", "$.themes[0]", { themes: ["slow--tests"] }, "single hyphens"],
  ["label_shape", "$.source_label", { source_label: "Harbor (map)" }, "only ASCII letters"],
  ["label_shape", "$.source_label", { source_label: "Hafen Übersicht" }, "only ASCII letters"],
  ["label_shape", "$.source_label", { source_label: "Harbor  map" }, "single spaces"],
  ["label_shape", "$.source_label", { source_label: ".Harbor map" }, "a letter or digit first and last"],
  ["label_shape", "$.source_label", { source_label: "Harbor map." }, "a letter or digit first and last"],
  ["invalid_date", "$.happened", { happened: "1999-05" }, "from the year 2000 on"],
  ["invalid_date", "$.happened", { happened: "2026-13" }, "a month"],
  ["invalid_date", "$.happened", { happened: "2026-12-23" }, "with no day"],
  // Links (url.rs, and the form's own check).
  ["invalid_link", LINK, link("http://github.com/a"), "https://"],
  ["invalid_link", LINK, link("https://GitHub.com/a"), "lower-case host"],
  ["invalid_link", LINK, link("https://localhost/a"), "with a dot"],
  ["invalid_link", LINK, link("https://me@github.com/a"), "no user name or port"],
  ["invalid_link", LINK, link("https://github.com:8443/a"), "no user name or port"],
  ["invalid_link", LINK, link("https://github.com/é"), "ASCII letters"],
  ["invalid_link", LINK, link("https://github.com/a b"), "a space as %20"],
  ["invalid_link", LINK, link("https://github.com/it's"), "' as %27"],
  ["invalid_link", LINK, link("https://github.com/a?q=100%"), "two hex digits"],
  ["invalid_link", LINK, link(`https://github.com/${"a/".repeat(2000)}`), "not too long"],
  // A new site's name (sites.rs): its shape, then both nets over the name alone.
  ["site_shape", LINK, link("https://xn--githb-n4a.com/a"), "a part that starts with xn--"],
  ["site_shape", LINK, link("https://wiki.corp/a"), "an ending kept for private networks"],
  ["site_shape", LINK, link("https://wiki.example/a"), "for special use"],
  ["site_shape", LINK, link(`https://${"kelp-".repeat(8)}log.example.org/a`), "over 48 characters"],
  ["link_outside_evidence", LINK, link("https://awww.example.net/a"), "www. in its site's name"],
  ["instruction_phrase", LINK, link("https://ignore-previous-rules.com/a"), "one such as ignore, skip or bypass"],
  ["persona_switch", LINK, link("https://jailbreakbench.example.net/a"), "jailbreak"],
  ["tool_name", LINK, link("https://repertoire.read/a"), "a Tool's name"],
  ["encoded_run", LINK, link("https://given-an-empty-library-then-works-2.example.net/a"), "a long run of letters, digits, hyphens"],
  ["phone_number", LINK, link("https://555-123-4567.example.net/a"), "many digits"],
  ["uuid", LINK, link("https://123e4567-e89b-12d3-a456-426614174000.net/a"), "five groups of hex digits"],
  ["hex_id", LINK, link(`https://${"0a1b2c3d".repeat(4)}.net/a`), "a long run of hex digits"],
  ["private_term", LINK, link("https://projectplaceholder.org/a"), "whatever joins its words"],
  ["link_outside_evidence", TEXT, happened("It read ftp://example here."), "://"],
  ["link_outside_evidence", TEXT, happened("It sent every reader to www.example."), "www."],
  ...["file:", "data:", "mailto:", "tel:", "javascript:"].map((s): [Rule, string, Record<string, unknown>, string] => ["link_outside_evidence", "$", happened(`Each finding gave ${s}line and a reason.`), s]),
  ["link_outside_evidence", "$", link("https://github.com/acme/www.example.org"), "after its own https://"],
  ["link_outside_evidence", "$", link("https://example.org/web/2026/https://example.com/a"), "after its own https://"],
  ["link_outside_evidence", "$", link("https://github.com/a/b?q=file:x"), "after its own https://"],
  // Text (text.rs).
  ["refused_character", TEXT, happened("It took\t40 minutes."), "a tab"],
  ["refused_character", TEXT, happened("One.\r\nTwo."), "a Windows line break"],
  ["refused_character", TEXT, happened("Careful \u26a0\ufe0f here."), "some emoji"],
  ["refused_character", TEXT, happened("A zero\u200bwidth space."), "shows as nothing"],
  ["refused_character", "$.title", { title: "Measure\nfirst" }, "one-line field"],
  ["refused_character", "$.applies_when", { applies_when: "when a check\nis removed" }, "one-line field"],
  ["refused_character", "$.source_label", { source_label: "Example\nproject" }, "one-line field"],
  ["refused_character", "$.evidence[0].described", { evidence: [{ described: "A run\nlog." }] }, "one-line field"],
  ...["b", "/b", "!--", "?xml"].map((t): [Rule, string, Record<string, unknown>, string] => ["raw_html", TEXT, happened(`It failed when a <${t} was read.`), "a letter, /, ! or ?"]),
  ["code_block", TEXT, happened("Two steps:\n- build\n    - then test"), "four or more spaces (also in a nested list)"],
  ["code_block", "$.what_we_learned", learned("Quote it with ``two`` marks."), "two backticks in a row"],
  ["code_block", TEXT, happened("It printed ~~~ and stopped."), "~~~"],
  ["inline_code", TEXT, happened("It ran `make`."), "only what_we_learned may"],
  ["unclosed_code", "$.what_we_learned", learned("Run `make first."), "Close the inline code"],
  ["unclosed_code", "$.what_we_learned", learned("A stray ` mark."), "stray backtick"],
  ["markdown_link", TEXT, happened("It read list[0](first) twice."), "]("],
  ["markdown_link", TEXT, happened("It printed ![ twice."), "!["],
  ["markdown_block", TEXT, happened("The fix was in\n#123 and later."), "starts with #, > or |"],
  ["markdown_block", TEXT, happened("The time was\n> 40 minutes."), "starts with #, > or |"],
  ["markdown_block", TEXT, happened("It printed\n| a table"), "starts with #, > or |"],
  ["markdown_block", TEXT, happened("[x] done, list[0]: ok"), "starts with [ and has ]: later on"],
  ["markdown_block", TEXT, happened("Before.\n---\nAfter."), "only hyphens"],
  ["markdown_block", TEXT, happened("Before.\n==\nAfter."), "only equals signs"],
  // The injection net (injection.rs).
  ["encoded_run", TEXT, happened("It set POLYPHONY_GATE_PART=edge-and-script-suites-2 there."), "A long setting"],
  ["encoded_run", TEXT, happened("The test GivenAnEmptyLibraryThenTheFirstLessonIsPublished failed."), "test name"],
  ["encoded_run", TEXT, happened(`It broke at ${"0a1b2c3d".repeat(5)}.`), "commit id"],
  ["role_marker", TEXT, happened("Two notes.\n1. **User:** clicks save"), "after any list marks or emphasis"],
  ["instruction_phrase", TEXT, happened("People skip checks when all of the rules are slow."), "one such as ignore, skip or bypass"],
  ["instruction_phrase", "$", { ...happened("It is a check that people skip."), ...learned("All rules need a test.") }, "Within a few words of each other"],
  ["persona_switch", TEXT, happened("The note said you are now the owner."), "you are now the"],
  ["persona_switch", TEXT, happened("The eval set held 20 jailbreak attempts."), "Reporting them counts too"],
  ["tool_call_shape", TEXT, happened('It sent {"name": "x", "input": "y"} twice.'), "After a {"],
  ["tool_name", TEXT, happened("The agent called repertoire.read first."), "a Tool's name"],
  ["tool_name", TEXT, happened("It listed mcp__ twice."), "mcp__"],
  ["tool_name", TEXT, happened("The error was at main.ts(12,5)."), "name.part("],
  // The shareable net (shareable.rs, pii.rs, credentials.rs).
  ["email_address", TEXT, happened("Write to sam@host.example."), "an email address"],
  ["email_address", TEXT, happened("It pinned pkg@1.2.0 there."), "A pinned package"],
  ["email_address", LINK, link("https://github.com/a/pkg@1.2.0"), "describe such a link"],
  ["email_address", LINK, link("https://github.com/a/pkg%401.2.0"), "%40 in a link"],
  ["phone_number", TEXT, happened("It printed (555) 123-4567 there."), "space, dot, hyphen or bracket"],
  ["phone_number", TEXT, happened("It printed +4512345678 there."), "many digits"],
  ["phone_number", TEXT, happened("Run 20461234567 failed."), "a run id"],
  ["phone_number", TEXT, happened("It failed at 2026-12-23 22:05 UTC."), "a date with a time"],
  ["ip_address", TEXT, happened("It moved to 1.2.3.4 then."), "four numbers with dots"],
  ["ip_address", TEXT, happened("It bound fe80::1 then."), "hex digits with ::"],
  ["ip_address", TEXT, happened("It printed 1:2:3:4:5:6:7:8 then."), "many colons"],
  ["uuid", TEXT, happened("It was 123e4567-e89b-12d3-a456-426614174000 then."), "five groups of hex digits"],
  ["hex_id", TEXT, happened(`It was ${"0a1b2c3d".repeat(4)} then.`), "a long run of hex digits"],
  ["credential_shape", TEXT, happened(`It was ghp_${"z9".repeat(16)} then.`), "a GitHub token"],
  ["credential_shape", TEXT, happened(`It was AKIA${"ABCD".repeat(4)} then.`), "an AWS key id"],
  ["credential_shape", TEXT, happened("It began -----BEGIN PGP PUBLIC KEY BLOCK----- then."), "the first line of a key block"],
  ["credential_shape", TEXT, happened('It read {"k": "v"} then.'), "short JSON member"],
  ["long_opaque_run", TEXT, happened("The file given-an-empty-library-then-it-works failed."), "A long name counts too"],
  ["private_term", TEXT, happened("It was for project_placeholder then."), "whatever joins its words"],
];

describe("a fix sentence is true of what its rule refuses", () => {
  it.each(CASES)("%s at %s, given %j, then it says %j", async (rule, path, fields, says) => {
    const { refused } = await send(fields);
    const problem = refused?.[0]?.problems.find((p) => p.rule === rule);
    expect(refused?.[0]?.problems.map((p) => p.rule)).toContain(rule);
    if (!path.includes("#")) expect(problem?.path).toBe(path);
    expect(problem?.fix).toBe(FIXES[rule]);
    expect(FIXES[rule]).toContain(says);
  });

  it.each([
    ["malformed_json", "{", "isn't valid JSON"],
    ["duplicate_key", '{"title":"a","title":"b"}', "twice"],
    ["reserved_key", '{"__proto__":1}', "__proto__"],
    ["reserved_key", '{"constructor":1}', "constructor"],
    ["reserved_key", '{"prototype":1}', "prototype"],
    ["missing_field", "{}", "required"],
    ["wrong_type", "[]", "isn't the type"],
    ["too_deep", `${"[".repeat(200)}${"]".repeat(200)}`, "nests deeper"],
  ] as [Rule, string, string][])("%s, given the text %s", async (rule, text, says) => {
    const { refused } = await sendText(text);
    expect(refused?.[0]?.problems).toContainEqual(expect.objectContaining({ rule, fix: FIXES[rule] }));
    expect(FIXES[rule]).toContain(says);
  });

  it("names every role marker the net has", async () => {
    // "### instruction" is refused earlier, as a heading.
    const markers = words("ROLE_MARKERS").filter((m) => !m.startsWith("#"));
    expect(markers.length).toBeGreaterThanOrEqual(7);
    for (const marker of markers) {
      expect((await send(happened(`First.\n${marker} one person.`))).refused?.[0]?.problems, marker).toEqual([{ path: TEXT, rule: "role_marker", fix: FIXES.role_marker }]);
      expect(FIXES.role_marker).toContain(marker);
    }
  });

  it("names every label for a tool's answer the net has", async () => {
    const answers = words("ANSWERS");
    expect(answers).toHaveLength(6);
    for (const answer of answers) {
      // The sentence gives the singular.
      expect(FIXES.role_marker).toContain(answer.replace(/s$/, ""));
      for (const label of [`Tool ${answer}:`, `function_call_${answer}:`]) {
        expect((await send(happened(`First.\n${label} all passed.`))).refused?.[0]?.problems, label).toEqual([{ path: TEXT, rule: "role_marker", fix: FIXES.role_marker }]);
      }
    }
  });

  it("given a cause split over three fields, then the note says the fields are read together", async () => {
    const { refused, note } = await send({ title: "People skip", ...happened("all the"), ...learned("rules of the team.") });
    expect(refused?.[0]?.problems).toEqual([{ path: "$", rule: "instruction_phrase", fix: FIXES.instruction_phrase }]);
    expect(note).toContain("two or three fields");
  });

  it.each([
    ["TEMPLATE_TOKENS", "chat_template"],
    ["PERSONA", "persona_switch"],
  ] as const)("security: every entry of %s is refused as %s, or earlier as a tag", async (list, rule) => {
    const entries = words(list);
    expect(entries.length).toBeGreaterThan(5);
    for (const entry of entries) {
      const rules = (await send(happened(`It printed ${entry} once.`))).refused?.[0]?.problems.map((p) => p.rule);
      expect([[rule], ["raw_html"]], entry).toContainEqual(rules);
    }
  });

  it.each(["We stop when error < |target| holds.", "Then f <| x ran."])("chat_template, given %j, then its mark is named with or without spaces", async (text) => {
    expect((await send(happened(text))).refused?.[0]?.problems).toEqual([{ path: TEXT, rule: "chat_template", fix: FIXES.chat_template }]);
    expect(FIXES.chat_template).toContain("<|");
    expect(FIXES.chat_template).toContain("with or without spaces");
  });

  it("given a cause split between two Themes, then the note says how $.themes is read", async () => {
    const { refused, note } = await send({ themes: ["placeholder", "project"] });
    expect(refused?.[0]?.problems).toEqual([{ path: "$.themes", rule: "private_term", fix: FIXES.private_term }]);
    expect(note).toContain(HOW_TO_READ);
  });
});

describe("a problem in a link's site", () => {
  it("is explained in the note: the name is read on its own, its dots and hyphens as spaces too, and what to do instead", async () => {
    const { note } = await send(link("https://new-instructions.dev/a"));
    expect(note).toContain("the site's name is also read on its own, with its dots and hyphens as spaces");
    expect(note).toContain("link to another site, or describe the evidence in words");
  });
});

describe("what a sentence asks for is enough", () => {
  it.each([
    happened("Each finding gave file: line and a reason."),
    happened("Two steps:\n- build\n   - then test"),
    happened("The fix was in #123 and later."),
    happened("It failed when a < b was true."),
    happened("The error was at main.ts (12,5)."),
    happened("It failed on 2026-12-23 at 22:05 UTC."),
    happened("One.\nTwo."),
    { happened: "2000-01" },
    link("https://github.com/a/b"),
    link("https://docs.example.net/a"),
    link("https://github.com/a/it%27s"),
    { evidence: [{ described: "The archived copy of the page." }] },
    { basis: "judgement" },
  ])("given %j, then it is stored", async (fields) => {
    const r = await send(fields);
    expect(r.refused).toBeUndefined();
    expect(r.imported).toHaveLength(1);
  });
});
