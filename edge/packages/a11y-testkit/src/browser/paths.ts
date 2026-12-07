// Where the a11y step reads browsers from and writes its output, from the
// repo root (found by walking up to edge/pnpm-workspace.yaml).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function repoRoot(from = process.cwd()): string {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, "edge", "pnpm-workspace.yaml"))) return d;
    if (dirname(d) === d) throw new Error(`no repo root above ${from}`);
  }
}

/** target/a11y/<package>/ for the package in `packageDir`. */
export function a11yOutDir(packageDir = process.cwd()): string {
  const name = (JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { name?: string }).name ?? "package";
  return join(repoRoot(packageDir), "target", "a11y", name.replace(/^@/, "").replace(/[^A-Za-z0-9.-]+/g, "-"));
}

/** The browsers the tools step installed and verified (never Playwright's own cache). */
export function browsersPath(packageDir = process.cwd()): string {
  return join(repoRoot(packageDir), "target", "browsers", "trees");
}
