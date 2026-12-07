#!/usr/bin/env node
// The environments check (INFRA-0003): every edge/workers/*/wrangler.jsonc
// under a root (default: this repo) follows the conventions in README.md.
// Prints every finding. Exit 0 on pass, 1 on any finding or error.
// Usage: check-workers.mjs [root]

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTree, formatFinding } from "./lib/tree.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? resolve(here, "../../.."));

try {
  const { workers, findings } = checkTree(root);
  for (const f of findings) console.log(formatFinding(f));
  if (findings.length > 0) {
    console.log(`environments: ${findings.length} finding(s)`);
    process.exit(1);
  }
  console.log(workers === 0 ? "environments: nothing to check (no Workers under edge/workers/)" : `environments: ${workers} Worker(s), no findings`);
} catch (e) {
  console.log(`environments: check failed: ${e && e.message ? e.message : e}`);
  process.exit(1);
}
