// The real drill's command, as restore-drill.mjs starts it, but reading a
// made-up night from the folder it is given in place of GitHub, Cloudflare
// and the live site.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openTerminal } from "../../../../../development/scripts/backup/drill/terminal.mjs";

let stop = () => process.exit(130);
const terminal = openTerminal({ input: process.stdin, output: process.stdout, interrupted: () => stop() });
console.log("STARTED");
const { runCommand } = await import("../../../../../development/scripts/backup/drill/command.mjs");
const from = process.argv[2];
const night = JSON.parse(readFileSync(join(from, "night.json"), "utf8"));
const files = new Map(night.files.map(([k, v]) => [k, new Uint8Array(Buffer.from(v, "base64"))]));
const sources = {
  preflight: async () => ({ gaps: [], vars: night.vars, bucket: { list: async () => new Map([...files].map(([k, v]) => [k, v.length])), get: async (k) => files.get(k) ?? null } }),
  build: (out) => cpSync(night.bundles, out, { recursive: true }),
  liveHome: async () => night.liveHome,
};
process.exitCode = await runCommand([], { terminal, sources, onStop: (f) => (stop = f) });
