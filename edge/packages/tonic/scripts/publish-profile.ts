// The publish command's entry point (TON-0003): what the content source's
// workflow runs, with plain `node` and nothing installed (D-233). It hands
// argv, the environment, files, stdout and stderr to the command in
// lib/command.ts and exits with its code. Usage: see lib/command.ts USAGE.
//
// The publish seed and the KV token come only from the environment
// (TONIC_PUBLISH_PRIVATE_KEY, CLOUDFLARE_KV_TOKEN), never argv, and are
// never printed.
import { readFile } from "node:fs/promises";
import { run } from "./lib/command.ts";

const code = await run(process.argv.slice(2), {
  fetch: globalThis.fetch,
  env: process.env,
  readFile: async (path) => new Uint8Array(await readFile(path)),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  now: () => new Date(),
  interactive: process.stderr.isTTY === true,
});
process.exitCode = code;
