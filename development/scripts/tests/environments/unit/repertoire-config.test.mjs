// REP-0007 PR 1: Repertoire's Library config on its way to the staging
// deploy. POLYPHONY_REPERTOIRE_CONFIG (a GitHub environment secret: it holds
// the Owner's private terms, D-347) is composed with content_licence from
// POLYPHONY_CONTENT_LICENCE and judged by Repertoire's own loader (the
// `node` entry of @polyphony/repertoire) for the environment, before any
// Worker deploys. Every problem names a member and a rule, never a value, and
// every private term is handed out on its own for ::add-mask::.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REPERTOIRE_CONFIG_ENVIRONMENTS, REPERTOIRE_CONFIG_VAR, REPERTOIRE_SOURCES, readRepertoireConfig, repertoireConfigProblem, repertoireMasks, repertoireSourcesFrom, shortPrivateTerms, unreadMembers } from "../../../environments/lib/repertoire.mjs";
import { checkConfig } from "../../../../../edge/packages/repertoire/src/node.ts";
import { LIBRARY, PLANTED, LICENCE, library } from "./repertoire-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SOURCES = { contentLicence: LICENCE };

/** Every string a result could print. */
const printed = (r) => JSON.stringify({ reason: r.reason, reasons: r.reasons });

test("Repertoire's package has a node entry beside the Worker ones, and no default", () => {
  const pkg = JSON.parse(readFileSync(join(REPO, "edge/packages/repertoire/package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.exports), ["."]);
  assert.deepEqual(Object.keys(pkg.exports["."]), ["workerd", "worker", "node"]);
  assert.equal(pkg.exports["."].node, "./src/node.ts");
});

test("given the Owner's Library config and the content licence, the composed config is what Repertoire's loader accepts for staging", () => {
  const r = readRepertoireConfig(library(), SOURCES, "staging");
  assert.equal(r.ok, true, r.reason);
  const v = JSON.parse(r.value);
  assert.equal(v.content_licence, LICENCE, "content_licence comes from POLYPHONY_CONTENT_LICENCE");
  assert.deepEqual(v.private_terms, LIBRARY.private_terms);
  assert.equal(checkConfig(r.value, "staging").ok, true, "the Worker's loader takes the same text");
});

test("the composed source is POLYPHONY_CONTENT_LICENCE, read from a process environment", () => {
  assert.deepEqual(REPERTOIRE_SOURCES, { contentLicence: "POLYPHONY_CONTENT_LICENCE" });
  assert.deepEqual(repertoireSourcesFrom({ POLYPHONY_CONTENT_LICENCE: LICENCE, OTHER: "x" }), { contentLicence: LICENCE });
  assert.equal(repertoireConfigProblem(library(), { POLYPHONY_CONTENT_LICENCE: LICENCE }), null);
});

test("staging's and production's Library configs are wired (REP-0010)", () => {
  assert.deepEqual(REPERTOIRE_CONFIG_ENVIRONMENTS, ["staging", "production"]);
});

test("security: given production's config with an empty private_terms list, it is refused naming the member; staging takes it (D-400)", () => {
  const empty = library({ private_terms: [] });
  const r = readRepertoireConfig(empty, SOURCES, "production");
  assert.equal(r.ok, false);
  assert.match(r.reason, /private_terms is empty/);
  assert.equal(readRepertoireConfig(empty, SOURCES, "staging").ok, true);
  assert.equal(readRepertoireConfig(library(), SOURCES, "production").ok, true, "with terms, production takes it");
});

test("given production's config with an empty private_terms list and another fault, every gap is named at once", () => {
  const r = readRepertoireConfig(library({ private_terms: [], themes: ["Not A Slug"] }), SOURCES, "production");
  assert.match(r.reason, /themes\[0\]/);
  assert.match(r.reason, /private_terms is empty/);
});

test("security: given a private term that is blank, production refuses it, so a blank one can't stand for a list", () => {
  for (const t of ["", " ", "\u200b"]) assert.equal(readRepertoireConfig(library({ private_terms: [t] }), SOURCES, "production").ok, false, JSON.stringify(t));
});

test("given a stored config that still holds the four old numbers, or nonsense in them, it is read in both environments and they are named (D-451)", () => {
  const old = { shelf_expiry_days: 90, max_open_proposals: 0, max_import_batch: "many", approval_expiry_minutes: null };
  for (const env of ["staging", "production"]) {
    assert.equal(readRepertoireConfig(library(old), SOURCES, env).ok, true, env);
    assert.equal(readRepertoireConfig(library(), SOURCES, env).ok, true, `${env}, without them`);
  }
  assert.deepEqual(unreadMembers(library(old)).sort(), Object.keys(old).sort());
  assert.deepEqual(unreadMembers(library({ max_import_batch: 1 })), ["max_import_batch"]);
  for (const raw of [undefined, "", "not json", "[]", library()]) assert.deepEqual(unreadMembers(raw), [], String(raw));
});

test("given private terms under three characters, they are named by position only", () => {
  assert.deepEqual(shortPrivateTerms(library({ private_terms: [PLANTED, "ab", "abc", "x"] })), [1, 3]);
  for (const raw of [undefined, "", "not json", "[]", JSON.stringify({ private_terms: "ab" })]) assert.deepEqual(shortPrivateTerms(raw), [], String(raw));
});

test("given POLYPHONY_REPERTOIRE_CONFIG missing, not JSON, or not an object, it is refused naming the variable", () => {
  for (const raw of [undefined, "", "not json", "[]", "null", "\"text\""]) {
    const r = readRepertoireConfig(raw, SOURCES, "staging");
    assert.equal(r.ok, false, String(raw));
    assert.match(r.reason, new RegExp(REPERTOIRE_CONFIG_VAR), String(raw));
  }
});

test("given a config naming content_licence, or no POLYPHONY_CONTENT_LICENCE, it is refused naming the source", () => {
  const named = readRepertoireConfig(library({ content_licence: "Other licence" }), SOURCES, "staging");
  assert.equal(named.ok, false);
  assert.match(named.reason, /names content_licence, which the deploy composes: it is POLYPHONY_CONTENT_LICENCE/);
  for (const contentLicence of [undefined, ""]) {
    const r = readRepertoireConfig(library(), { contentLicence }, "staging");
    assert.equal(r.ok, false);
    assert.match(r.reason, /POLYPHONY_CONTENT_LICENCE is not set/);
  }
});

test("given a config Repertoire's loader refuses, every member and rule is named, all at once", () => {
  const r = readRepertoireConfig(library({ themes: ["Not A Slug"], content_licences: "x", evidence_hosts: ["10.0.0.1"] }), SOURCES, "staging");
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /Repertoire refuses themes\[0\] \(not_a_slug\)/.test(x)), r.reason);
  assert.ok(r.reasons.some((x) => /\(unknown_field\)/.test(x)), r.reason);
  assert.ok(r.reasons.some((x) => /Repertoire refuses evidence_hosts\[0\]/.test(x)), r.reason);
  const missing = readRepertoireConfig(JSON.stringify({ themes: ["testing"] }), SOURCES, "staging");
  assert.equal(missing.ok, false);
  assert.ok(missing.reasons.length >= 2, "each missing required member is its own line (D-104)");
});

test("given a synthetic config, staging takes it and production refuses it (the production rule, pinned here; REP-0010 deploys it)", () => {
  assert.equal(readRepertoireConfig(library({ synthetic: true }), SOURCES, "staging").ok, true);
  const p = readRepertoireConfig(library({ synthetic: true }), SOURCES, "production");
  assert.equal(p.ok, false);
  assert.match(p.reason, /Repertoire refuses/);
  assert.equal(readRepertoireConfig(library(), SOURCES, "production").ok, true, "a real config is deployable in production");
});

test("given a config that names no Source label, or not the one staging's seed uses, it is taken in every environment (D-450)", () => {
  for (const environment of REPERTOIRE_CONFIG_ENVIRONMENTS) {
    for (const source_labels of [["Other project"], [], undefined]) {
      const r = readRepertoireConfig(library({ source_labels }), SOURCES, environment);
      assert.equal(r.ok, true, `${environment}, source_labels: ${JSON.stringify(source_labels)}: ${r.reason}`);
    }
  }
});

test("given a config with no evidence_hosts, or an empty list, with the four old numbers or without, it is taken in every environment (D-451)", () => {
  const old = { shelf_expiry_days: 90, max_open_proposals: 50, max_import_batch: 25, approval_expiry_minutes: 15 };
  for (const environment of REPERTOIRE_CONFIG_ENVIRONMENTS) {
    for (const evidence_hosts of [["example.org"], [], undefined]) {
      for (const numbers of [old, {}]) {
        const r = readRepertoireConfig(library({ ...numbers, evidence_hosts }), SOURCES, environment);
        assert.equal(r.ok, true, `${environment}, evidence_hosts: ${JSON.stringify(evidence_hosts)}: ${r.reason}`);
      }
    }
  }
});

test("security: given a config without private_terms or security_themes, no environment takes it, whatever else it leaves out (D-451)", () => {
  for (const environment of REPERTOIRE_CONFIG_ENVIRONMENTS) {
    for (const name of ["private_terms", "security_themes"]) {
      const r = readRepertoireConfig(library({ evidence_hosts: undefined, [name]: undefined }), SOURCES, environment);
      assert.equal(r.ok, false, `${environment}, ${name}`);
      assert.match(r.reason, new RegExp(name));
    }
  }
});

test("staging's seed config is synthetic, holds no private terms, and Repertoire's loader takes it on staging only", () => {
  const text = readFileSync(join(REPO, "development/live/repertoire/staging-seed/config.json"), "utf8");
  const v = JSON.parse(text);
  assert.equal(v.synthetic, true);
  assert.deepEqual(v.private_terms, []);
  assert.equal(checkConfig(text, "staging").ok, true);
  assert.equal(checkConfig(text, "production").ok, false);
});

test("security: given a planted private term, no refusal of any kind prints it", () => {
  const cases = [
    readRepertoireConfig(library({ themes: ["Not A Slug"] }), SOURCES, "staging"),
    readRepertoireConfig(library({ content_licence: "x" }), SOURCES, "staging"),
    readRepertoireConfig(library({ private_terms: [PLANTED, PLANTED] }), SOURCES, "staging"),
    readRepertoireConfig(library({ private_terms: [`${PLANTED}${"x".repeat(400)}`] }), SOURCES, "staging"),
    readRepertoireConfig(library({ private_terms: [PLANTED], [PLANTED]: 1 }), SOURCES, "staging"),
    readRepertoireConfig(library(), {}, "staging"),
    readRepertoireConfig(library({ synthetic: true }), SOURCES, "production"),
    readRepertoireConfig(library({ source_labels: ["# Not a label"] }), SOURCES, "staging"),
  ];
  for (const r of cases) {
    assert.equal(r.ok, false);
    assert.ok(!printed(r).includes(PLANTED), printed(r));
  }
});

test("security: every private term is handed out for ::add-mask:: on its own, whatever else is wrong with the config", () => {
  assert.deepEqual(repertoireMasks(library()), LIBRARY.private_terms);
  assert.deepEqual(repertoireMasks(library({ themes: ["Not A Slug"], content_licence: "x" })), LIBRARY.private_terms, "a refused config still masks its terms");
  assert.deepEqual(repertoireMasks(library({ private_terms: [`${PLANTED}\nsecond line`, 7, PLANTED] })), [PLANTED, "second line"], "each line of a term, once; nothing for a non-string");
  assert.deepEqual(repertoireMasks(library({ private_terms: [` ${PLANTED}  `] })), [` ${PLANTED}  `, PLANTED], "a term with spaces at its ends is masked bare too");
  for (const raw of [undefined, "", "not json", "[]", JSON.stringify({ private_terms: "one" })]) assert.deepEqual(repertoireMasks(raw), [], String(raw));
});
