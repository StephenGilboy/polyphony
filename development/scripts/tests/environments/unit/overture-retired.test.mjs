// OVT-0011 PR 7 (FU-799): the home page's words left the deploy config for a
// Page in Fugue. Three members of POLYPHONY_OVERTURE_SITE held them; they are
// ignored now, so a variable that still has them deploys, and so does a
// revert. One list names them, and this guard fails while anything else reads
// one of the vars or placeholders they filled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OVERTURE_SITE_MEMBERS, RETIRED_SITE_MEMBERS, readOvertureSite, retiredSiteNotice } from "../../../environments/lib/overture.mjs";
import { VAR_PLACEHOLDERS } from "../../../environments/lib/rules.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const LIST = "development/scripts/environments/lib/overture.mjs";
const SITE = { jurisdiction: "Fixture County", contact: "https://contact.example.net/robin" };
const OLD = { description: "secret-value", examples: ["secret-value"], showcase: { heading: "secret-value" } };
const config = join(REPO, "development/scripts/deploy/lib/config.mjs");

test("given a site config that still has the retired members, whatever they hold, then it is read as if they weren't there", () => {
  assert.deepEqual(Object.keys(OLD), Object.keys(RETIRED_SITE_MEMBERS));
  const plain = readOvertureSite(JSON.stringify(SITE));
  assert.ok(plain.ok, plain.reason);
  assert.deepEqual(readOvertureSite(JSON.stringify({ ...SITE, ...OLD })), plain);
  for (const odd of [null, 7, "x".repeat(9_999), []]) assert.deepEqual(readOvertureSite(JSON.stringify({ ...SITE, description: odd, examples: odd, showcase: odd })), plain);
});

test("given retired members, then one line names those that are there, never a value, and says to leave them", () => {
  assert.match(retiredSiteNotice(JSON.stringify({ ...SITE, ...OLD })), /^POLYPHONY_OVERTURE_SITE still has description, examples, showcase: ignored, .*Leave them for now/);
  assert.match(retiredSiteNotice(JSON.stringify({ ...SITE, examples: ["secret-value"] })), /still has examples: ignored/);
  assert.doesNotMatch(retiredSiteNotice(JSON.stringify({ ...SITE, ...OLD })), /secret-value/);
  for (const none of [JSON.stringify(SITE), "not json", undefined, JSON.stringify(OLD)]) assert.equal(retiredSiteNotice(none), null);
});

test("security: given any other member Overture doesn't read, then it is still refused by name", () => {
  for (const name of ["Description", "colour", "__proto__x"]) {
    const r = readOvertureSite(JSON.stringify({ ...SITE, ...OLD, [name]: "secret-value" }));
    assert.equal(r.ok, false);
    assert.match(r.reason, new RegExp(`doesn't read: ${name}$`));
    assert.doesNotMatch(r.reason, /secret-value/);
  }
});

test("given the start check of a job that deploys, then it prints the line; a job that doesn't deploy says nothing", () => {
  const check = (job) => spawnSync("node", [config, "check", job], { encoding: "utf8", env: { PATH: process.env.PATH, POLYPHONY_OVERTURE_SITE: JSON.stringify({ ...SITE, ...OLD }) } });
  for (const job of ["staging", "production-plan", "production"]) assert.match(check(job).stdout, /^deploy: note: POLYPHONY_OVERTURE_SITE still has description, examples, showcase: ignored/m, job);
  assert.doesNotMatch(check("staging-live").stdout, /POLYPHONY_OVERTURE_SITE/);
});

test("guard: given every source, sample and fixture, then none but the one list names a var or placeholder of the retired members (FU-799)", () => {
  const vars = Object.values(RETIRED_SITE_MEMBERS);
  const placeholders = ["{{site-description}}", "{{agent-examples}}", "{{showcase}}"];
  const grep = (flags, words) => {
    const r = spawnSync("git", ["-C", REPO, "grep", "-l", "--untracked", ...flags, ...words.flatMap((w) => ["-e", w]), "--", ".", ":!development/backlog", ":!requirements", ":!development/scripts/tests/environments/unit/overture-retired.test.mjs"], { encoding: "utf8" });
    assert.ok(r.status === 0 || r.status === 1, r.stderr);
    return r.stdout.split("\n").filter(Boolean);
  };
  assert.deepEqual(grep(["-w", "-F"], vars), [LIST]);
  assert.deepEqual(grep(["-F"], placeholders), []);
  // The control: the search does find a var that is read.
  assert.ok(grep(["-w", "-F"], ["OWNER_JURISDICTION"]).includes("edge/workers/overture/src/domain/config.ts"));
  for (const p of placeholders) assert.ok(!(p in VAR_PLACEHOLDERS), p);
  for (const m of Object.keys(RETIRED_SITE_MEMBERS)) assert.ok(!(m in OVERTURE_SITE_MEMBERS), m);
});
