#!/usr/bin/env node
// The parity check (PLAT-0020, D-372): every difference between staging and
// production is listed in parity-allowed.json with a reason. Reads repo files
// only, never the environment's values.
//
// Usage: parity.mjs [--markdown] [repo]   exit 0 when every difference is
// explained, 1 naming each unexplained, stale or invalid entry, 2 on bad usage.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { differences, judge, parityFacts, readRepoFacts, refExistsIn, renderMarkdown } from "./lib/parity.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function main(argv) {
  const markdown = argv.includes("--markdown");
  const rest = argv.filter((a) => a !== "--markdown");
  if (rest.length > 1 || rest.some((a) => a.startsWith("-"))) {
    console.error("usage: parity.mjs [--markdown] [repo]");
    return 2;
  }
  const repo = resolve(rest[0] ?? join(HERE, "../../.."));
  const facts = parityFacts(readRepoFacts(repo));
  const allowed = JSON.parse(readFileSync(join(repo, "development/scripts/environments/parity-allowed.json"), "utf8"));
  const judged = judge(differences(facts), allowed.differences, refExistsIn(repo));
  if (markdown) console.log(renderMarkdown(facts, judged));
  for (const d of judged.unexplained) console.error(`parity: ${d.kind} "${d.subject}" differs between staging and production and parity-allowed.json doesn't say why (D-372)`);
  for (const e of judged.stale) console.error(`parity: parity-allowed.json's ${e.kind} "${e.subject}" no longer differs; remove the entry`);
  for (const e of judged.invalid) console.error(`parity: parity-allowed.json's ${e.kind} "${e.subject}": ${e.problems.join(", ")}`);
  const bad = judged.unexplained.length + judged.stale.length + judged.invalid.length;
  if (!markdown && bad === 0) console.log(`parity: ${judged.explained.length} differences, each explained`);
  return bad === 0 ? 0 : 1;
}

process.exit(main(process.argv.slice(2)));
