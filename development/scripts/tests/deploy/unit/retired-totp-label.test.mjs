// FER-0012 PR 4 (D-374): staging's Owner TOTP secret is no longer derived from
// its state passphrase. The retired HKDF label must never come back: a secret
// derived under it would change with every state rotation and lock the Owner
// out again. History (decisions, plans, PR notes) may name it; code may not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
// Built in parts so this file never holds the label itself.
const RETIRED = ["polyphony", "staging", "totp", "v1"].join("/");
const RETIRED_NAMES = [["with", "staging", "totp"].join("-"), ["POLYPHONY", "STAGING", "TOTP", "SECRET"].join("_"), ["derive", "Staging", "Totp", "Secret"].join("")];
// Records of what was, not code: they keep the old names on purpose.
const HISTORY = /^(requirements\/|development\/backlog\/|GLOSSARY\.md$)/;

const tracked = () => execFileSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" }).split("\0").filter(Boolean);

test("security: the retired staging TOTP label appears in no code, script, workflow or runbook (FER-0012, D-374)", () => {
  const found = tracked()
    .filter((f) => !HISTORY.test(f))
    .filter((f) => {
      try {
        return readFileSync(join(REPO, f), "utf8").includes(RETIRED);
      } catch {
        return false;
      }
    });
  assert.deepEqual(found, []);
});

test("security: the retired staging TOTP command, variable and function appear in no deploy, bootstrap or live-check code (FER-0012, D-374)", () => {
  const code = /^(development\/scripts\/(deploy|bootstrap)\/|development\/live\/(lib|hook)\/|\.github\/workflows\/)/;
  const found = [];
  for (const f of tracked().filter((x) => code.test(x))) {
    const text = readFileSync(join(REPO, f), "utf8");
    for (const n of RETIRED_NAMES) if (text.includes(n)) found.push(`${f}: ${n}`);
  }
  assert.deepEqual(found, []);
});
