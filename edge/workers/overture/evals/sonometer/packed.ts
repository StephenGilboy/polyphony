// A packed Sonometer for the comparison (OVT-0019). It has no dependency, so it is
// unpacked and nothing is installed.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { CHAT_SETTING } from "../preflight.ts";

/** Runs it in `root`. Its environment is its own: the sample limits, and nothing that is set here (D-428). */
export type Sonometer = (root: string, ...args: string[]) => { readonly status: number | null; readonly stdout: string; readonly stderr: string };

/** Unpacks `file` in a new folder under `into`, which `remove` takes away. */
export function unpack(file: string, into: string): { readonly sonometer: Sonometer; readonly remove: () => void } {
  const folder = mkdtempSync(join(into, "sonometer-packed-"));
  const remove = () => rmSync(folder, { recursive: true, force: true });
  try {
    execFileSync("tar", ["-xzf", resolve(file), "-C", folder]);
    const { bin } = JSON.parse(readFileSync(join(folder, "package/package.json"), "utf8")) as { bin: { sonometer: string } };
    const command = [join(import.meta.dirname, "no-network.ts"), join(folder, "package", bin.sonometer)];
    const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", [CHAT_SETTING]: "sample" };
    return { remove, sonometer: (root, ...args) => spawnSync(process.execPath, ["--import", ...command, ...args], { cwd: root, env, encoding: "utf8", maxBuffer: 1 << 26 }) };
  } catch (error) {
    remove();
    throw error;
  }
}
