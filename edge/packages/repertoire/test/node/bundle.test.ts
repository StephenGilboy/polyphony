// REP-0002 PR 5: fixture Workers built for production with wrangler's own
// bundler (`deploy --dry-run`, nothing leaves the machine), then inspected.
// Prints the gzipped size of the WASM a Worker ships, alone and beside
// Counterpoint's, for the PR notes (measured against the Worker size limit
// there, not asserted). Runs in Node, not workerd: it spawns wrangler.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";

const pkg = join(import.meta.dirname, "..", "..");
const repo = join(pkg, "..", "..", "..");
const fixtures = join(pkg, "test", "fixtures", "workers");
const scratch = mkdtempSync(join(tmpdir(), "repertoire-bundle-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Builds a fixture Worker for production; returns its output directory. */
function build(name: string): string {
  const out = join(scratch, name);
  execFileSync(join(pkg, "node_modules", ".bin", "wrangler"), ["deploy", "--dry-run", "--outdir", out, "-c", join(fixtures, name, "wrangler.jsonc")], {
    cwd: pkg,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG: "error", CI: "true" },
    stdio: "pipe",
  });
  return out;
}

function bundleText(dir: string): string {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".js") || f.endsWith(".mjs"))
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
}

/** The raw exports crates/repertoire-wasm/exports.txt names. */
function committedExports(): string[] {
  return readFileSync(join(repo, "crates", "repertoire-wasm", "exports.txt"), "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"))
    .map((l) => l.slice(0, l.indexOf(":")))
    .sort();
}

describe("security: a Worker bundle built for production", () => {
  it("holds one WASM whose exports equal the committed list, and no node:fs", () => {
    const out = build("clean");
    const text = bundleText(out);
    expect(text).not.toMatch(/node:fs|readFileSync/);
    const wasm = readdirSync(out).filter((f) => f.endsWith(".wasm"));
    expect(wasm).toHaveLength(1);
    const bytes = readFileSync(join(out, wasm[0] ?? ""));
    const names = WebAssembly.Module.exports(new WebAssembly.Module(bytes))
      .map((e) => e.name)
      .filter((n) => n !== "memory" && !n.startsWith("__"))
      .sort();
    expect(names).toEqual(committedExports());
    console.log(`WASM-SIZE bytes=${bytes.length} gzip=${gzipSync(bytes, { level: 9 }).length} js-gzip=${gzipSync(text, { level: 9 }).length}`);
  });

  it("holds Counterpoint's and Repertoire's WASM side by side when a Worker loads both", () => {
    const out = build("both");
    const wasm = readdirSync(out).filter((f) => f.endsWith(".wasm"));
    expect(wasm).toHaveLength(2);
    const sizes = wasm.map((f) => readFileSync(join(out, f)));
    const total = sizes.reduce((n, b) => n + b.length, 0);
    const gz = sizes.reduce((n, b) => n + gzipSync(b, { level: 9 }).length, 0) + gzipSync(bundleText(out), { level: 9 }).length;
    console.log(`BOTH-SIZE wasm-bytes=${total} gzip-total=${gz}`);
  });
});

describe("security: a Worker that imports the raw WASM bindings", () => {
  it("fails to build, because the package exports only its checked API", () => {
    let message = "";
    try {
      build("raw");
    } catch (e) {
      message = String((e as { stderr?: Buffer }).stderr ?? e);
    }
    expect(message).toMatch(/repertoire\/wasm|not exported|Could not resolve|Missing/);
  });
});
