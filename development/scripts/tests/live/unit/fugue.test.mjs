// FUG-0011 PR 4: the live Fugue suite (development/live/fugue). After every
// staging deploy, fugue.scope-advertised checks without a token that
// Cadence's and Fermata's metadata list fugue:read and fugue:respond. On a
// run that may send a Sign-in mail, the token checks share the run's one
// sign-in: the Tool list, an Owner Tool's unknown-Tool error, fugue.latest's
// exact empty answer or a page, and the Responses round trip (or, with no
// Post published, the not-found answer that proves Responses are open).
// Each passes against the honest fake world and fails, naming itself,
// against a world wrong in exactly one way; answer text never reaches the
// report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive } from "../../../../live/lib/main.mjs";
import { FUGUE_PUBLIC_TOOLS, OWNER_TOOL } from "../../../../live/fugue/index.mjs";
import { PUBLIC_SCOPES } from "../../../../live/fermata/scenarios.mjs";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS, FUGUE_ANSWER_MARK, fugueTools } from "./fake.mjs";

const DEPLOYED = { components: [...STAGING_COMPONENTS.components, "motif-fugue", "mail-capture"], stagingOnly: [], held: [] };
const MOTIFS = ["echo", "tonic", "fugue"];
const MAIL = { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" };
const IDS = ["fugue.scope-advertised", "fugue.tools-listed", "fugue.owner-tools-hidden", "fugue.latest", "fugue.responses", "fugue.page"];
const POSTS = [{ slug: "first-post", poll: true }];

async function run(world, { over = MAIL, components = DEPLOYED, select = "component:fugue" } = {}) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", select], vars: vars({ ...WORKERS_DEV, ...over }), fetch: world.fetch, io: s.io, components });
  return { code, text: s.out.stdout.join("\n"), all: s.all() };
}
const world = (opts = {}) => fakeWorld({ motifs: MOTIFS, ...opts });
const line = (text, id) => text.split("\n").find((l) => l.startsWith(`live-check: ok ${id}:`) || l.startsWith(`live-check: FAIL ${id}:`)) ?? "";
const ok = (text, id) => line(text, id).startsWith(`live-check: ok ${id}:`);

test("given the Tool lists, Fugue's Public Tools are exactly its manifest's Tools with a Public scope, and the Owner Tool called needs a Private one", () => {
  const tools = fugueTools();
  assert.equal(tools.length, 24, "every Tool in Fugue's manifest was read");
  assert.ok(tools.every((t) => typeof t.name === "string" && t.name.startsWith("fugue.")));
  assert.deepEqual([...FUGUE_PUBLIC_TOOLS].sort(), tools.filter((t) => PUBLIC_SCOPES.includes(t.scope)).map((t) => t.name).sort());
  assert.equal(tools.find((t) => t.name === OWNER_TOOL)?.scope, "fugue:read_private", "the Owner Tool the nightly calls only reads");
});

test("given the honest world before any publish, every Fugue check passes: latest has no items and no cursor, and a Response to an unlisted Post gets the not-found answer", async () => {
  const r = await run(world());
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.match(line(r.text, "fugue.latest"), /no items and no cursor/);
  assert.match(line(r.text, "fugue.responses"), / - WARNING: no staging Post published/);
});

test("given a published Post with a Poll, the round trip sends, lists, withdraws a Response, then reacts and votes, leaving no Response", async () => {
  const w = world({ fuguePosts: POSTS });
  const r = await run(w);
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.match(line(r.text, "fugue.latest"), /1 item\(s\) and a cursor/);
  assert.match(line(r.text, "fugue.responses"), /withdrawn and gone; a Reaction counted; a Vote counted$/);
  const calls = w.seen.filter((q) => q.headers["mcp-name"]?.startsWith("fugue.")).map((q) => q.headers["mcp-name"]);
  for (const t of ["fugue.respond", "fugue.withdraw", "fugue.react", "fugue.vote"]) assert.ok(calls.includes(t), t);
});

test("given an index whose newest page holds only unpublished entries (published, then unpublished), fugue.latest's no items with a cursor passes, and fugue.responses takes the no-Post path", async () => {
  const r = await run(world({ fugueIndex: true }));
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.match(line(r.text, "fugue.latest"), /no items, with a cursor/);
  assert.match(line(r.text, "fugue.responses"), / - WARNING: no staging Post published/);
});

test("given a published Post without a Poll, no Vote is sent", async () => {
  const w = world({ fuguePosts: [{ slug: "first-post", poll: false }] });
  const r = await run(w);
  assert.equal(r.code, 0, r.text);
  assert.match(line(r.text, "fugue.responses"), /the Post has no Poll$/);
  assert.ok(!w.seen.some((q) => q.headers["mcp-name"] === "fugue.vote"));
});

test("given no staging home Page, fugue.page by the Slot home passes on Fugue's not-found answer; given one, on the Page placed home", async () => {
  const none = await run(world());
  assert.ok(ok(none.text, "fugue.page"), none.text);
  assert.match(line(none.text, "fugue.page"), / - WARNING: no staging home Page/);
  const home = await run(world({ fugueHome: true }));
  assert.equal(home.code, 0, home.text);
  assert.match(line(home.text, "fugue.page"), /the home Page: 2 Block\(s\), placed home$/);
  assert.ok(!home.all.includes(FUGUE_ANSWER_MARK), "answer text never reaches the report");
  assert.ok(!home.all.includes("welcome"), "the home Page's slug never reaches the report");
});

for (const misbehave of ["fugue-page-placed-path", "fugue-page-no-slot"]) {
  test(`security: given a home Page where ${misbehave}, fugue.page fails and the report names it`, async () => {
    const r = await run(world({ misbehave, fugueHome: true }));
    assert.equal(r.code, 1, r.text);
    assert.match(line(r.text, "fugue.page"), /^live-check: FAIL /, r.text);
  });
}

test("security: answer text and Response references never reach the report", async () => {
  const r = await run(world({ fuguePosts: POSTS }));
  assert.equal(r.code, 0, r.text);
  for (const part of [FUGUE_ANSWER_MARK, "first-post", "ref-1"]) assert.ok(!r.all.includes(part), part);
});

for (const [misbehave, id, posts] of [
  ["fugue-scope-unlisted", "fugue.scope-advertised", []],
  ["fugue-tools-missing", "fugue.tools-listed", []],
  ["fugue-owner-listed", "fugue.tools-listed", []],
  ["fugue-owner-answered", "fugue.owner-tools-hidden", []],
  ["fugue-items-no-cursor", "fugue.latest", POSTS],
  ["fugue-owner-other-code", "fugue.owner-tools-hidden", []],
  ["fugue-respond-twice", "fugue.responses", POSTS],
  ["fugue-latest-extra", "fugue.latest", []],
  ["fugue-latest-cursor-empty", "fugue.latest", []],
  ["fugue-latest-cursor-number", "fugue.latest", POSTS],
  ["fugue-latest-tool-error", "fugue.latest", []],
  ["fugue-closed", "fugue.responses", []],
  ["fugue-unlisted-stored", "fugue.responses", []],
  ["fugue-closed", "fugue.responses", POSTS],
  ["fugue-respond-drops", "fugue.responses", POSTS],
  ["fugue-withdraw-keeps", "fugue.responses", POSTS],
  ["fugue-react-fails", "fugue.responses", POSTS],
  ["fugue-vote-fails", "fugue.responses", POSTS],
  ["fugue-page-both-answered", "fugue.page", []],
  ["fugue-page-tool-error", "fugue.page", []],
]) {
  test(`security: given a world where ${misbehave}${posts.length ? " with a Post" : ""}, ${id} fails and the report names it`, async () => {
    const r = await run(world({ misbehave, fuguePosts: posts }));
    assert.equal(r.code, 1, r.text);
    assert.match(line(r.text, id), /^live-check: FAIL /, r.text);
    assert.ok(!r.all.includes(FUGUE_ANSWER_MARK), "answer text never reaches the report");
  });
}

test("budget: on a deploy's run (no Sign-in mail allowed), only the no-token check runs, and no sign-in is sent", async () => {
  const w = world();
  const r = await run(w, { over: {} });
  assert.equal(r.code, 0, r.text);
  assert.ok(ok(r.text, "fugue.scope-advertised"), r.text);
  for (const id of IDS.slice(1)) assert.match(line(r.text, id), / - none deployed$/, id);
  assert.ok(!w.seen.some((q) => new URL(q.url).pathname.startsWith("/oauth/")));
});

test("budget: the Fugue, Tonic, Cadence and Fermata checks share one sign-in; the attack chain asks for the other", async () => {
  const w = world({ fuguePosts: POSTS });
  const r = await run(w, { select: "without-need:workers-dev" });
  assert.equal(r.code, 0, r.text);
  for (const id of [...IDS, "tonic.tools-listed", "cadence.echo-end-to-end", "fermata.sign-in-replay"]) assert.ok(ok(r.text, id), `${id}: ${r.text}`);
  assert.equal(w.signInMails(), 2, "more than two Sign-in mails were made");
});

test("given Fugue not deployed (held), every Fugue check has nothing to target", async () => {
  const r = await run(fakeWorld(), { components: { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] } });
  assert.equal(r.code, 0, r.text);
  for (const id of IDS) assert.match(line(r.text, id), / - none deployed$/, id);
});
