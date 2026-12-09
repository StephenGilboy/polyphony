// The screen-reader job's outputs step (ACC-0003, acceptance 7). Reads every
// package's results for one reader from <root>/<reader>/<package>/results.json,
// merges and checks them, and writes three job outputs (passed, failed,
// outside) plus a step summary. A missing, unfinished or malformed file
// writes no outputs at all, so the nightly report counts the reader as
// "could not run" and closes nothing. Any page finding (a transcript with a
// credential shape included) fails the step after the outputs are written,
// so a pull request's check is red and the nightly report still reads them.
// Outside causes alone don't fail this step: the setup or run step that met
// them has already failed, and they stay apart from page findings.
//
// Usage: node outputs.mjs <voiceover|nvda> <root>
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeResults, outputsOf, READERS } from "../src/results.ts";

function summary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, text);
  else process.stdout.write(text);
}

function readAll(dir) {
  if (!existsSync(dir)) return [];
  const all = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(dir, entry.name, "results.json");
    if (!existsSync(file)) continue;
    try {
      all.push(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      all.push({ malformed: `${entry.name}/results.json is not JSON` });
    }
  }
  return all;
}

const escape = (s) => String(s).replace(/[|<>`\\]/g, (c) => `\\${c}`);

function main(argv = process.argv.slice(2)) {
  const [reader, root] = argv;
  if (!READERS.includes(reader) || !root) {
    summary(`### Screen readers\n\nCould not run: usage is outputs.mjs <voiceover|nvda> <root>. No outputs written.\n`);
    return 2;
  }
  const all = readAll(join(root, reader));
  const bad = all.find((r) => r && typeof r === "object" && "malformed" in r);
  const merged = bad ? { ok: false, reason: bad.malformed } : mergeResults(all);
  if (!merged.ok) {
    summary(`### Screen readers: ${reader}\n\nCould not run: ${escape(merged.reason)}. No outputs written, so the nightly report changes no issue for ${reader}.\n`);
    return 1;
  }
  const r = merged.results;
  const out = outputsOf(r);
  const output = process.env.GITHUB_OUTPUT;
  const lines = `passed=${out.passed}\nfailed=${out.failed}\noutside=${out.outside}\n`;
  if (output) appendFileSync(output, lines);
  else process.stdout.write(lines);
  const findings = r.failed.length ? r.failed.map((f) => `- \`${escape(f.key)}\`: ${escape(f.cause)}`).join("\n") : "None.";
  const outside = r.outside.length ? r.outside.map((o) => `- ${escape(o.cause)}`).join("\n") : "None.";
  summary(
    `### Screen readers: ${reader}\n\n${r.passed.length} passed, ${r.failed.length} page finding(s), ${r.outside.length} outside cause(s).\n\n` +
      `#### Page findings\n\n${findings}\n\n#### Could not run (outside our pages)\n\n${outside}\n`,
  );
  if (r.failed.length > 0) {
    process.stderr.write(`${r.failed.length} page finding(s) for ${reader}: ${r.failed.map((f) => `${f.key} (${f.cause})`).join(", ")}\n`);
    return 1;
  }
  return 0;
}

process.exitCode = main();
