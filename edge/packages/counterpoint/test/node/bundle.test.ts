// CTR-0003 security 4 and the raw-bindings scenario: fixture Workers built
// for production with wrangler's own bundler (`deploy --dry-run`, nothing
// leaves the machine), then inspected. Also prints the gzipped size of the
// WASM a Worker ships (acceptance 4). Runs in Node, not workerd: it spawns
// wrangler.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, describe, expect, it } from "vitest";

const pkg = join(import.meta.dirname, "..", "..");
const fixtures = join(pkg, "test", "fixtures", "workers");
const scratch = mkdtempSync(join(tmpdir(), "counterpoint-bundle-"));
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

describe("security: a Worker bundle built for production", () => {
  it("holds no test keys or claims builder when the Worker imports only @polyphony/counterpoint", () => {
    const out = build("clean");
    assertNoTestMaterial(bundleText(out));
    const wasm = readdirSync(out).filter((f) => f.endsWith(".wasm"));
    expect(wasm).toHaveLength(1);
    const bytes = readFileSync(join(out, wasm[0] ?? ""));
    console.log(`WASM-SIZE bytes=${bytes.length} gzip=${gzipSync(bytes, { level: 9 }).length} js-gzip=${gzipSync(bundleText(out), { level: 9 }).length}`);
  });

  it("fails the inspection when the Worker imports the testkit's claims module", () => {
    const out = build("poisoned");
    expect(() => assertNoTestMaterial(bundleText(out))).toThrow(/test material/);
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
    expect(message).toMatch(/counterpoint\/wasm|not exported|Could not resolve|Missing/);
  });
});
