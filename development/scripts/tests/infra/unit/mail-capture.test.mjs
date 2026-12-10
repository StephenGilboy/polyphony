// INFRA-0007 (D-280): staging's mail capture never reaches production's
// infrastructure. Reads the committed roots; no tofu, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const rootText = (root) =>
  readdirSync(join(REPO, "infra/roots", root))
    .filter((f) => f.endsWith(".tf") || f.endsWith(".tfvars"))
    .map((f) => readFileSync(join(REPO, "infra/roots", root, f), "utf8"))
    .join("\n");

test("security: given the production and shared roots, neither makes an Email Routing rule, routing DNS or anything of the mail capture store", () => {
  for (const root of ["production", "shared"]) {
    const text = rootText(root);
    for (const re of [/cloudflare_email_routing_rule/, /cloudflare_email_routing_dns/, /mail[-_]capture/, /modules\/email\b/]) {
      assert.doesNotMatch(text, re, `${root}: ${re}`);
    }
  }
});

test("given the staging root, it calls the mail capture module with the staging Worker and outputs the address as sensitive", () => {
  const text = readFileSync(join(REPO, "infra/roots/staging/mail-capture.tf"), "utf8");
  assert.match(text, /source\s*=\s*"\.\.\/\.\.\/modules\/mail-capture"/);
  assert.match(text, /mail_capture_worker\s*=\s*"polyphony-mail-capture-staging"/);
  assert.match(text, /output "mail_capture_address" \{[^\n]*\n(?:  [^\n]*\n)*?  sensitive\s*=\s*true\n\}/);
  // The DNS and sending subdomain are the bootstrap's (Dec 10 decision), never CI's.
  assert.doesNotMatch(text, /resource "cloudflare_email_(routing_dns|sending_subdomain)"/);
});
