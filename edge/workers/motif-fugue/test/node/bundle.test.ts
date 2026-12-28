// The Worker as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine, no
// Cloudflare credentials in the child), and Wrangler's own reading of
// wrangler.jsonc. Runs in Node: it spawns wrangler. From the Motif
// template, with Fugue's storage bindings and fixtures (FUG-0003).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { FIXTURE_MARKER, INDEX_KEY, SECRETS } from "../fixtures/config.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";

const COMPONENT = "motif-fugue";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: the production bundle", () => {
  it("holds no test key or claims marker, no fixture marker, test index key or test secret", () => {
    expect(bundle.text.length).toBeGreaterThan(0);
    assertNoTestMaterial(bundle.text);
    for (const s of [FIXTURE_MARKER, INDEX_KEY.jwk.x, INDEX_KEY.publicKeyHex, ...SECRETS]) expect(bundle.text.includes(s), s).toBe(false);
  });

  it("has no input from the testkits, or any test or fixture path", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, no routes, and workers_dev and preview_urls false", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.routes ?? []).toEqual([]);
    expect(config.route).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    // FUG-0011: Responses open in local and staging, closed in production; the
    // issuer, Owner SubjectId and config are the deploy's placeholders (local: .dev.vars).
    const responses = { FUGUE_RESPONSES: env === "production" ? "closed" : "open" };
    // FUG-0011 PR 3: FUGUE_CONFIG is the deploy's {{fugue-config}} (local: .dev.vars).
    // FUG-0019: SITE_ORIGIN is the deploy's too, and no level names DRAFT_LINKS, so draft links are closed everywhere.
    const deployed = env === undefined ? {} : { CADENCE_ISSUER: "{{mcp-url}}", OWNER_SUBJECT_ID: "{{owner-subject-id}}", FUGUE_CONFIG: "{{fugue-config}}", BACKUP_SETTINGS: "{{backup-settings}}", SITE_ORIGIN: "{{site-origin}}" };
    expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env ?? "local", ...responses, ...deployed });
    // Exactly D1 `DB`, R2 `POSTS` and the Queue producer `MODERATION` (FUG-0005), named for <env>; nothing else.
    const level = env ?? "local";
    expect(config.d1_databases.map((d) => [d.binding, d.database_name, d.migrations_dir])).toEqual([["DB", `polyphony-fugue-${level}`, "migrations"]]);
    expect(config.r2_buckets.map((b) => [b.binding, b.bucket_name])).toEqual([["POSTS", `polyphony-fugue-${level}`]]);
    expect(config.d1_databases[0]?.database_id).toBe(env === undefined ? "00000000-0000-4000-8000-0000000f0003" : `{{fugue-d1-id-${env}}}`);
    expect(config.kv_namespaces).toEqual([]);
    expect(config.services).toEqual([]);
    expect(config.durable_objects.bindings).toEqual([]);
    expect((config.queues.producers ?? []).map((q) => [q.binding, q.queue])).toEqual([["MODERATION", `polyphony-fugue-${level}`]]);
    expect(config.queues.consumers ?? []).toEqual([]);
  });
});
