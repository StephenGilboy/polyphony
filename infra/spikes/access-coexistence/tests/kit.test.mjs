// INFRA-0005: the probe kit's pure parts: the staging guard, the result
// writer and the config renderer. Security scenarios first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { holders, canaryProblems, routesFor, PROBE_WORKER } from "../lib/guard.mjs";
import { recordsFromTail, render, judge, splice } from "../lib/findings.mjs";

const SPIKE = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "staging.example.test";
const SENTINEL = `sentinel-${Math.random().toString(36).slice(2)}`;

test("security: given a real Worker holding one of the probe's routes, the guard refuses; the probe's own routes and other paths are fine", () => {
  const routes = [
    { pattern: `${HOST}/mcp*`, script: "polyphony-cadence-staging" },
    { pattern: `${HOST}/oauth*`, script: PROBE_WORKER },
    { pattern: `${HOST}/connect*`, script: "polyphony-overture-staging" },
  ];
  assert.deepEqual(holders(routes, HOST), [`${HOST}/mcp* -> polyphony-cadence-staging`]);
  assert.deepEqual(holders([], HOST), []);
});

test("security: given an expired, nearly expired or missing canary, the guard refuses, naming the renewal", () => {
  const now = Date.parse("2027-01-01T00:00:00Z");
  assert.match(canaryProblems([{ name: "polyphony-canary-staging", expires_at: "2026-12-31T00:00:00Z" }], now).join(), /access-rotate\.sh canary --renew/);
  assert.match(canaryProblems([{ name: "polyphony-canary-staging", expires_at: "2027-01-01T12:00:00Z" }], now).join(), /renew/);
  assert.match(canaryProblems([], now).join(), /not on the account/);
  assert.deepEqual(canaryProblems([{ name: "polyphony-canary-staging", expires_at: "2027-03-01T00:00:00Z" }], now), []);
});

test("security: given tail output with values in unknown fields, the result writer keeps only presence and verdicts", () => {
  const rec = { tag: "polyphony-probe", path: "/mcp", method: "POST", step: 2, jwt: { present: true, verified: true, reason: "ok", kind: "service_token", token: SENTINEL }, common_name_equals_client_id: true, headers: { cf_access_client_id: SENTINEL, cf_access_client_secret: true, authorization: false, cf_authorization_cookie: false }, extra: SENTINEL };
  const tail = JSON.stringify({ logs: [{ message: [JSON.stringify(rec)] }], event: { request: { url: `https://${HOST}/mcp?${SENTINEL}` } } });
  const records = recordsFromTail(`${tail}\nnot json\n`);
  assert.equal(records.length, 1);
  const md = render([], records, "2027-01-01");
  assert.ok(!md.includes(SENTINEL), md);
  assert.equal(records[0].headers.id, false, "a non-boolean presence is not counted as present");
});

test("given each step's expectation, the writer judges it: refusals with nothing reaching the Worker, arrivals verified, production unchanged", () => {
  const reached = [{ step: 2, path: "/mcp", jwt: { verified: true } }];
  assert.ok(judge({ step: 1, path: "/mcp", expect: "refused", status: "403" }, reached));
  assert.ok(judge({ step: 1, path: "/mcp", expect: "refused", status: "302", access_redirect: true }, reached));
  assert.ok(!judge({ step: 1, path: "/mcp", expect: "refused", status: "302", access_redirect: false }, reached), "a redirect elsewhere is not Access refusing");
  assert.ok(!judge({ step: 2, path: "/mcp", expect: "refused", status: "403" }, reached), "a request that reached the Worker was not refused by Access");
  assert.ok(judge({ step: 2, path: "/mcp", expect: "reached", status: "401" }, reached));
  assert.ok(!judge({ step: 2, path: "/oauth/token", expect: "reached", status: "200" }, reached));
  assert.ok(judge({ step: 5, path: "/", expect: "same", status: "200", baseline: "200" }, []));
  assert.ok(!judge({ step: 5, path: "/", expect: "same", status: "200", baseline: "404" }, []));
  assert.ok(judge({ step: 6, path: "/", expect: "none", status: "404" }, []));
  assert.ok(!judge({ step: 6, path: "/", expect: "none", status: "200" }, []));
  assert.ok(judge({ step: 7, path: "/mcp", expect: "ok", status: "0" }, []));
});

test("given a fixture run, the writer fills FINDING.md's results section and leaves the rest", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-findings-"));
  try {
    const finding = join(dir, "FINDING.md");
    writeFileSync(finding, readFileSync(join(SPIKE, "FINDING.md"), "utf8"));
    const steps = [
      { step: 1, case: "no credentials", path: "/mcp", expect: "refused", status: "403", access_redirect: false },
      { step: 2, case: "CI token", path: "/mcp", expect: "reached", status: "401" },
    ];
    writeFileSync(join(dir, "steps.jsonl"), steps.map((s) => JSON.stringify(s)).join("\n"));
    const rec = { tag: "polyphony-probe", path: "/mcp", method: "POST", step: 2, jwt: { present: true, verified: true, reason: "ok", kind: "service_token" }, common_name_equals_client_id: true, headers: { cf_access_client_id: true, cf_access_client_secret: true, authorization: false, cf_authorization_cookie: false } };
    writeFileSync(join(dir, "tail.jsonl"), JSON.stringify({ logs: [{ message: [JSON.stringify(rec)] }] }));
    const r = spawnSync(process.execPath, [join(SPIKE, "lib/findings.mjs"), join(dir, "steps.jsonl"), join(dir, "tail.jsonl"), finding, "2027-01-01"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const out = readFileSync(finding, "utf8");
    assert.match(out, /Run on 2027-01-01\./);
    assert.match(out, /\| 2 \| CI token \| reached \| 401 \| yes \|/);
    assert.match(out, /\| POST \| `\/mcp` \| yes \| yes \| service_token \| yes \| yes \| yes \| no \| no \|/);
    assert.ok(out.startsWith("# INFRA-0005 finding"), "the head is kept");
    assert.throws(() => splice("no markers", "x"), /markers/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("given a staging host, the rendered config holds exactly D-44's Cadence and Fermata routes, no workers.dev and no preview URLs", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-render-"));
  try {
    const out = join(dir, "wrangler.jsonc");
    const r = spawnSync(process.execPath, [join(SPIKE, "lib/render.mjs"), HOST, "kv-fixture", "https://team.example.test", "aud-fixture", out], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const cfg = JSON.parse(readFileSync(out, "utf8").replace(/^\s*\/\/.*$/gm, ""));
    assert.deepEqual(cfg.routes.map((x) => x.pattern), routesFor(HOST));
    assert.deepEqual(routesFor(HOST), [`${HOST}/mcp*`, `${HOST}/.well-known/oauth-protected-resource/mcp*`, `${HOST}/oauth*`, `${HOST}/.well-known/oauth-authorization-server*`, `${HOST}/.well-known/openid-configuration*`]);
    assert.equal(cfg.workers_dev, false);
    assert.equal(cfg.preview_urls, false);
    assert.equal(cfg.name, PROBE_WORKER);
    assert.deepEqual(cfg.vars, { ACCESS_TEAM_DOMAIN: "https://team.example.test", ACCESS_AUD: "aud-fixture", PROBE_ORIGIN: `https://${HOST}` });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
