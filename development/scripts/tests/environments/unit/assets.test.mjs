// OVT-0001 (FU-100, D-86): the conventions for a Worker's static assets.
// Every request goes through the Worker first, so its one headers module
// answers everything; the directory stays inside the Worker's own folder;
// the binding is the same at every level; and Cloudflare's own _headers and
// _redirects files, a second source of headers and routes, are refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OBSERVABILITY, checkWorker } from "../../../environments/lib/rules.mjs";
import { checkTree } from "../../../environments/lib/tree.mjs";

const GOOD = new URL("../fixtures/good/", import.meta.url).pathname;
const ASSETS = { directory: "./public", binding: "ASSETS", run_worker_first: true, html_handling: "none", not_found_handling: "none" };
const route = (p) => ({ pattern: `{{host}}${p}`, zone_name: "{{zone}}" });
// Production's are the home page, the legal pages, the page shell's assets (CAD-0005, D-369) and the chat (OVT-0007).
const ROUTES = {
  staging: ["/connect*", "/chat*", "/pages*", "/draft*", "/", "/index.md", "/llms.txt", "/.well-known/ai-catalog.json", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt", "/*"].map(route),
  production: ["/connect/assets*", "/chat*", "/pages*", "/draft*", "/", "/index.md", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt", "/*"].map(route),
};

function level(env, assets = ASSETS) {
  return {
    name: `polyphony-overture-${env}`,
    workers_dev: false,
    preview_urls: false,
    ...(env === "local" ? {} : { routes: ROUTES[env], observability: OBSERVABILITY }),
    ...(assets === undefined ? {} : { assets }),
    vars: { POLYPHONY_ENVIRONMENT: env },
  };
}
function config(over = {}) {
  const c = { main: "src/index.ts", ...level("local", over.local ?? ASSETS), env: { staging: level("staging", over.staging ?? ASSETS), production: level("production", over.production ?? ASSETS) } };
  for (const [k, v] of Object.entries(over)) {
    if (v !== null) continue;
    if (k === "local") delete c.assets;
    else delete c.env[k].assets;
  }
  return c;
}
const rules = (c) => checkWorker("overture", c).findings.map((f) => f.rule);

test("given the assets block Overture uses, at every level, then nothing is found", () => {
  assert.deepEqual(checkWorker("overture", config()).findings, []);
});

test("security: given the Worker not first, or Cloudflare's HTML or not-found handling, then it is refused (one headers module, D-86)", () => {
  for (const [k, v] of [
    ["run_worker_first", false],
    ["run_worker_first", ["/connect/*"]],
    ["html_handling", "auto-trailing-slash"],
    ["not_found_handling", "single-page-application"],
    ["not_found_handling", "404-page"],
  ]) {
    assert.ok(rules(config({ staging: { ...ASSETS, [k]: v } })).includes("assets-setting"), `${k}=${JSON.stringify(v)}`);
  }
  for (const k of ["run_worker_first", "html_handling", "not_found_handling"]) {
    const { [k]: _, ...rest } = ASSETS;
    assert.ok(rules(config({ production: rest })).includes("assets-setting"), `${k} left out`);
  }
});

test("security: given an assets directory outside the Worker's folder, or the folder itself, then it is refused", () => {
  for (const directory of ["../fermata/public", "/etc", "./public/../../cadence", ".", "./", "", "public/..", 7]) {
    assert.ok(rules(config({ local: { ...ASSETS, directory } })).includes("assets-directory"), JSON.stringify(directory));
  }
});

test("given a binding name missing at one level or different, then the bindings rule names it", () => {
  assert.ok(rules(config({ production: { ...ASSETS, binding: "STATIC" } })).includes("binding-names"));
  assert.ok(rules(config({ staging: null })).includes("binding-names"));
  const { binding: _, ...noBinding } = ASSETS;
  assert.ok(rules(config({ local: noBinding })).includes("assets-shape"));
});

test("given an unknown key in the assets block, or one that isn't an object, then it is refused", () => {
  assert.ok(rules(config({ staging: { ...ASSETS, serve_directly: true } })).includes("unknown-key"));
  assert.ok(rules(config({ staging: "./public" })).includes("assets-shape"));
});

function treeWith(edit) {
  const t = mkdtempSync(join(tmpdir(), "assets-tree-"));
  cpSync(GOOD, t, { recursive: true });
  edit(join(t, "edge", "workers", "overture"));
  return t;
}
const treeRules = (t) => checkTree(t).findings.map((f) => f.rule);

test("given the good fixture tree, whose Overture serves a public folder, then nothing is found", () => {
  assert.deepEqual(checkTree(GOOD).findings, []);
});

test("security: given a _headers or _redirects file anywhere in the assets folder, then it is refused (a second source of headers and routes)", () => {
  for (const f of ["_headers", "_redirects", "connect/_headers"]) {
    const t = treeWith((w) => writeFileSync(join(w, "public", f), "/*\n  X-Test: 1\n"));
    try {
      assert.ok(treeRules(t).includes("assets-file"), f);
    } finally {
      rmSync(t, { recursive: true, force: true });
    }
  }
});

test("security: given an assets folder that is missing or a symlink out of the Worker's folder, then it is refused", () => {
  const missing = treeWith((w) => rmSync(join(w, "public"), { recursive: true }));
  const linked = treeWith((w) => {
    rmSync(join(w, "public"), { recursive: true });
    symlinkSync(join(w, "..", "cadence"), join(w, "public"));
  });
  try {
    assert.ok(treeRules(missing).includes("assets-directory"));
    assert.ok(treeRules(linked).includes("assets-directory"));
  } finally {
    rmSync(missing, { recursive: true, force: true });
    rmSync(linked, { recursive: true, force: true });
  }
});
