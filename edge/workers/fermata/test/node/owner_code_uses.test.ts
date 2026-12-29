// FER-0019 (D-441), in Node: every place that checks an Owner code names what
// the code would do, and everything that makes an Owner proof is listed here.
// A new caller fails this test until someone adds it and answers for it.
// What the list answers for each is in owner_code.test.ts.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = resolve(import.meta.dirname, "..", "..", "src");
const files = readdirSync(src, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".ts"))
  .map((e) => join(e.parentPath, e.name));
/** Where `pattern` matches in the source, comments left out: the file, and the match's first group. */
const uses = (pattern: RegExp): string[] =>
  files
    .flatMap((f) => [...readFileSync(f, "utf8").replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "").matchAll(pattern)].map((m) => `${relative(src, f)}: ${m[1] ?? ""}`))
    .toSorted();

describe("security: given any use of an Owner code, then Counterpoint's list says whether it needs the inbox", () => {
  it("then every caller of checkOwnerCode is one of these, with its use", () => {
    expect(uses(/(?<!function )checkOwnerCode\((?:c\.)?db, \{ use: ([^,]+),/g)).toEqual([
      "shell/grants_view/ask.ts: what.use",
      'shell/grants_view/authenticator.ts: "confirm_authenticator"',
      "shell/grants_view/confirm.ts: { confirm: found.kind }",
      'shell/grants_view/page.ts: "owner_step"',
      'shell/grants_view/page.ts: "switch_lockdown"',
      'shell/owner_grant/release.ts: "release_grant"',
    ]);
    expect(uses(/(?<!function )(checkOwnerCode)\(/g)).toHaveLength(6);
    // The two that ask.ts passes on: both need the inbox.
    expect(uses(/\{ use: ("new_[a-z_]+")/g)).toEqual(['shell/grants_view/ask.ts: "new_authenticator"', 'shell/grants_view/ask.ts: "new_backup_codes"']);
  });

  it("then an authenticator setup, or a new backup set, is made only where the mailed code is checked, or with an authenticator that code made", () => {
    expect(uses(/(?<!function )(insertPendingEnrolment)\(/g)).toEqual(["shell/grants_view/inbox_code.ts: insertPendingEnrolment"]);
    expect(uses(/(?<!function )(replaceBackupSet)\(/g)).toEqual(["shell/grants_view/authenticator.ts: replaceBackupSet", "shell/grants_view/inbox_code.ts: replaceBackupSet"]);
  });
});
