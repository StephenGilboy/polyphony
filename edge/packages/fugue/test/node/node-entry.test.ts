// FUG-0002 acceptance 1, in Node: the `node` entry under the pinned Node
// (.node-version), in a child process with no flags, loads the same WASM
// from disk and gives the committed scenario's answers, which the Workers
// pool gives too (acceptance.test.ts). The package resolves to its real
// path, outside node_modules, so Node's type stripping runs on it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const pkg = join(import.meta.dirname, "..", "..");
const repo = join(pkg, "..", "..", "..");

describe("@polyphony/fugue in Node", () => {
  it("runs under the pinned Node version", () => {
    const pinned = readFileSync(join(repo, ".node-version"), "utf8").trim();
    expect(process.version).toBe(`v${pinned.replace(/^v/, "")}`);
  });

  it("loads through the node condition from src/node.ts and answers as the Workers pool does", () => {
    const out = execFileSync(process.execPath, [join(pkg, "test", "fixtures", "node-run.ts")], { cwd: pkg, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const { resolved, answers } = JSON.parse(out) as { resolved: string; answers: unknown };
    expect(resolved).toBe(pathToFileURL(join(pkg, "src", "node.ts")).href);
    expect(resolved).not.toContain("node_modules");
    const expected = JSON.parse(readFileSync(join(pkg, "test", "fixtures", "scenario-expected.json"), "utf8")) as unknown;
    expect(answers).toEqual(expected);
  });

  it("has only the workerd, worker and node conditions, in that order, and no default", () => {
    const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { exports: Record<string, Record<string, string>> };
    expect(Object.keys(manifest.exports)).toEqual(["."]);
    expect(Object.keys(manifest.exports["."] ?? {})).toEqual(["workerd", "worker", "node"]);
  });
});
