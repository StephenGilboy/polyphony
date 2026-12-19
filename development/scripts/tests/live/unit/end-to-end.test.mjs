// CAD-0003 PR 3: the live end-to-end check (cadence.echo-end-to-end). On a
// run that may send a Sign-in mail, it signs in through Fermata once (the
// form, the mail from the capture store, consent, the code exchange) and
// calls Echo through Cadence with the token it got: Marco gets Polo, and the
// token altered by one character gets Cadence's one 401 invalid_token. It
// passes against the honest fake world and fails, naming itself, against a
// world wrong in exactly one way. The token never reaches the report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive } from "../../../../live/lib/main.mjs";
import { fakeWorld, vars, sink, WORKERS_DEV, STAGING_COMPONENTS } from "./fake.mjs";

const ID = "cadence.echo-end-to-end";
const DEPLOYED = { ...STAGING_COMPONENTS, components: [...STAGING_COMPONENTS.components, "mail-capture"] };
const MAIL = { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" };
// The fake Fermata's access token (fermata-fake.mjs, its default mark).
const TOKEN = "body-or-header-secret-text:at";

async function run(world, { over = MAIL, components = DEPLOYED } = {}) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:cadence"], vars: vars({ ...WORKERS_DEV, ...over }), fetch: world.fetch, io: s.io, components });
  return { code, text: s.out.stdout.join("\n"), all: s.all() };
}
const line = (text) => text.split("\n").find((l) => l.startsWith(`live-check: ok ${ID}:`) || l.startsWith(`live-check: FAIL ${ID}:`)) ?? "";

test("given the honest world on a run that may send a Sign-in mail, the end-to-end check signs in, gets Polo for Marco and the one 401 for an altered token", async () => {
  const w = fakeWorld();
  const r = await run(w);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, new RegExp(`^live-check: ok ${ID.replace(".", "\\.")}: `, "m"));
  const calls = w.seen.filter((q) => q.url === "https://staging.example.test/mcp" && q.headers.authorization?.startsWith("Bearer body-or-header"));
  assert.equal(calls.length, 2, "one call with the token, one with it altered");
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].headers["mcp-method"], "tools/call");
  assert.equal(calls[0].headers["mcp-name"], "echo.say");
});

test("given Echo answering as one server-sent event, the check still reads Polo", async () => {
  const r = await run(fakeWorld({ misbehave: "echo-sse" }));
  assert.equal(r.code, 0, r.text);
});

for (const misbehave of ["issued-refused", "echo-wrong-answer", "altered-accepted", "altered-own-reason"]) {
  test(`security: given a world where ${misbehave}, the end-to-end check fails and the report names it`, async () => {
    const r = await run(fakeWorld({ misbehave }));
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, new RegExp(`^live-check: FAIL ${ID.replace(".", "\\.")}: `, "m"));
  });
}

test("security: the access token, its altered copy, the Sign-in link and the cookie never reach the report", async () => {
  for (const misbehave of [null, "echo-wrong-answer", "altered-accepted"]) {
    const r = await run(fakeWorld({ misbehave }));
    for (const part of [TOKEN, `${TOKEN.slice(0, -1)}A`, "/oauth/link/", "__Host-fermata-sign-in="]) assert.ok(!r.all.includes(part), `${misbehave}: ${part}`);
  }
});

test("budget: two Sign-in mails a run: the replay and the end-to-end check share one sign-in; the attack chain (FER-0006) asks for the other", async () => {
  const w = fakeWorld();
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "without-need:workers-dev"], vars: vars({ ...WORKERS_DEV, ...MAIL }), fetch: w.fetch, io: s.io, components: DEPLOYED });
  assert.equal(code, 0, s.out.stdout.join("\n"));
  const text = s.out.stdout.join("\n");
  for (const id of [ID, "fermata.sign-in-replay"]) assert.match(text, new RegExp(`^live-check: ok ${id.replace(".", "\\.")}: `, "m"));
  assert.equal(w.signInMails(), 2, "more than two Sign-in mails were made");
});

test("budget: on a deploy's run (no Sign-in mail allowed), or without Echo, Fermata or the capture store, the check has nothing to target and sends no sign-in", async () => {
  const cases = [
    { over: {} },
    { over: { GITHUB_WORKFLOW_REF: "o/r/.github/workflows/deploy.yml@refs/heads/main" } },
    ...["motif-echo", "fermata", "mail-capture"].map((c) => ({ components: { ...DEPLOYED, components: DEPLOYED.components.filter((x) => x !== c) } })),
  ];
  for (const c of cases) {
    // Without Echo deployed, Cadence binds Tonic alone and offers only its Scope (D-379).
    const w = fakeWorld(c.components?.components.includes("motif-echo") === false ? { motifs: ["tonic"] } : {});
    const r = await run(w, c);
    assert.equal(r.code, 0, r.text);
    assert.match(line(r.text), / - none deployed$/, JSON.stringify(c));
    assert.ok(!w.seen.some((q) => new URL(q.url).pathname.startsWith("/oauth/")), JSON.stringify(c));
  }
});
