// A copy of this checkout for the comparison to change (OVT-0019), under the
// ignored target/. Its installed packages are links into the original, and Node
// follows a link to the real folder, so `@polyphony/*` is loaded from there. What
// is changed here, cases.json and models.ts, is imported by relative paths.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const PARTS = [".sonometer", "development/scripts/environments/lib", "development/threat-model.md", "edge"];
/** Built and not in git. */
const WASM = "edge/packages/counterpoint/wasm";

export interface Copy {
  readonly root: string;
  /** Replaces the one place in a file that holds `from`. */
  change(path: string, from: string | RegExp, to: string): void;
  /** Takes the copy away. A link goes, and what it leads to stays. */
  remove(): void;
}

export function copyOf(repo: string): Copy {
  mkdirSync(join(repo, "target"), { recursive: true });
  const root = mkdtempSync(join(repo, "target/sonometer-copy-"));
  const remove = () => rmSync(root, { recursive: true, force: true });
  try {
    const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...PARTS], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 });
    // A file that git still lists and somebody deleted has nothing to copy.
    for (const path of listed.split("\0").filter((p) => p !== "" && existsSync(join(repo, p)))) cpSync(join(repo, path), join(root, path));
    cpSync(join(repo, WASM), join(root, WASM), { recursive: true });
    const packages = ["edge/packages", "edge/workers"].flatMap((d) => readdirSync(join(repo, d)).map((name) => `${d}/${name}`));
    for (const path of ["edge", ...packages].map((d) => `${d}/node_modules`)) {
      if (existsSync(join(repo, path)) && existsSync(dirname(join(root, path)))) symlinkSync(join(repo, path), join(root, path));
    }
  } catch (error) {
    remove();
    throw error;
  }
  return {
    root,
    remove,
    change(path, from, to) {
      const text = readFileSync(join(root, path), "utf8");
      const parts = text.split(from);
      if (parts.length !== 2) throw new Error(`${path} should hold what is changed exactly once, and holds it ${parts.length - 1} times`);
      writeFileSync(join(root, path), parts.join(to));
    },
  };
}
