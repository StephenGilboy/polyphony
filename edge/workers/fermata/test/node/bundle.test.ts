// Fermata as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine), and
// Wrangler's own reading of wrangler.jsonc. Runs in Node: it spawns wrangler.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";
import { readSignInConfig } from "../../src/domain/sign_in/config.ts";
import { SIGN_IN_LIMIT, TEST_SECRET, TEST_SITEKEY, identityOf } from "../fixtures/config.ts";

const COMPONENT = "fermata";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: given a production build, when it is inspected", () => {
  it("then no test pepper, Owner email, Owner SubjectId or vectors file is in it", () => {
    expect(bundle.text.length).toBeGreaterThan(0);
    assertNoTestMaterial(bundle.text);
    for (const env of ["local", "staging", "production"] as const) {
      const id = identityOf(env);
      for (const s of [id.pepper, id.ownerEmail, id.ownerSubjectId]) expect(bundle.text.includes(s), s).toBe(false);
    }
  });

  it("then its sign-in seam is the email sign-in (FER-0003 PR 4), and its two entrypoints for Cadence are exported", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs).toContain(join(worker, "src", "shell", "oauth", "sign_in", "email.ts"));
    expect(inputs).toContain(join(worker, "src", "domain", "sign_in", "mail.ts"));
    expect(inputs.some((p) => p.includes(`${sep}testkit${sep}`))).toBe(false);
    // esbuild writes a class as `var TokenAuthority = class extends WorkerEntrypoint2`.
    for (const name of ["TokenAuthority", "OwnerPages"]) {
      expect(bundle.text).toMatch(new RegExp(`(class ${name}|${name} = class) extends WorkerEntrypoint`));
      expect(bundle.text).toMatch(new RegExp(`export\\s*\\{[^}]*${name}`));
    }
  });

  it("has no input from the testkits, any test or fixture path, or the vectors", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures|vectors)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  const routes = (host: string) => [
    { pattern: `${host}/oauth*`, zone_name: "{{zone}}" },
    { pattern: `${host}/.well-known/oauth-authorization-server*`, zone_name: "{{zone}}" },
    { pattern: `${host}/.well-known/openid-configuration*`, zone_name: "{{zone}}" },
  ];

  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, workers_dev and preview_urls false, the route table's rows only outside local, and no binding but its environment, its own D1, its sign-in limit and its mail", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.route).toBeUndefined();
    expect(config.routes ?? []).toEqual(env === undefined ? [] : routes("{{host}}"));
    // Plain vars: the environment, and in staging and production the deploy's placeholders (FER-0004, D-104).
    expect(config.vars).toEqual(
      env === undefined
        ? { POLYPHONY_ENVIRONMENT: "local", OWNER_PAGES: "on" }
        : {
            POLYPHONY_ENVIRONMENT: env,
            FERMATA_ISSUER: "{{oauth-issuer}}",
            FERMATA_RESOURCE: "{{mcp-url}}",
            OWNER_SUBJECT_ID: "{{owner-subject-id}}",
            FERMATA_LIFETIMES: "{{fermata-lifetimes}}",
            FERMATA_SIGN_IN_LIMITS: "{{fermata-sign-in-limits}}",
            // What its nightly copy is sealed to and says about itself (OPS-0005).
            BACKUP_SETTINGS: "{{backup-settings}}",
            // Staging's Turnstile is Cloudflare's public test pair (FER-0003 PR 3c, D-267); production's comes with its widget (FU-497).
            ...(env === "staging" ? { TURNSTILE_SITEKEY: TEST_SITEKEY, TURNSTILE_SECRET: TEST_SECRET } : {}),
            // The Sign-in mail's sender in every deployed env, and staging's capture address, filled by the deploy (FER-0003 PR 4b, D-269).
            SIGN_IN_SENDER: "{{sign-in-sender}}",
            ...(env === "staging" ? { MAIL_CAPTURE_ADDRESS: "{{mail-capture-address}}" } : {}),
            // The pages' settings (FER-0003 PR 6, D-318); production's from the deploy config since CAD-0005.
            ...(env === "staging" ? { SITE_NAME: "{{site-name}}", PRIVACY_HREF: "{{privacy-href}}" } : {}),
            ...(env === "production" ? { SITE_NAME: "{{site-name}}", PRIVACY_HREF: "{{privacy-href}}", TURNSTILE_SITEKEY: "{{fermata-turnstile-sitekey}}" } : {}),
            // The live components, filled by the deploy (D-379, FU-746).
            LIVE_COMPONENTS: "{{live-components}}",
            // Staging's Access team and application (FER-0014, D-46); production has no Access.
            // The Owner's own pages (FER-0013, D-426): closed on production until the first page that needs them there.
            OWNER_PAGES: env === "staging" ? "on" : "off",
            ...(env === "staging" ? { ACCESS_TEAM_DOMAIN: "{{access-team-domain}}", ACCESS_AUD: "{{access-aud}}" } : {}),
          },
    );
    // The per-network sign-in limit (FER-0003 PR 3b, D-268) and the OAuth endpoints' (FU-727, D-359): each its own namespace per environment; deployed envs carry the marker the deploy fills.
    expect(config.ratelimits).toEqual(
      env === undefined
        ? [
            { name: "SIGN_IN_IP_LIMIT", namespace_id: "7031000", simple: { limit: 1000, period: 60 } },
            { name: "OAUTH_NETWORK_LIMIT", namespace_id: "7031003", simple: { limit: 1000, period: 60 } },
          ]
        : [
            { name: "SIGN_IN_IP_LIMIT", namespace_id: env === "staging" ? "7031002" : "7031001", simple: { limit: 1, period: 60 } },
            { name: "OAUTH_NETWORK_LIMIT", namespace_id: env === "staging" ? "7031005" : "7031004", simple: { limit: 1, period: 60 } },
          ],
    );
    // The library's store (FER-0004, D-255): OAUTH_KV, a synthetic local id, a placeholder elsewhere.
    expect(config.kv_namespaces.map((k) => [k.binding, k.id])).toEqual([["OAUTH_KV", env === undefined ? "00000000000040008000000fe4000004" : `{{fermata-kv-id-${env}}}`]]);
    // CIMD fetches only public addresses; without the flag the library turns CIMD off with a warning.
    expect(config.compatibility_flags).toContain("global_fetch_strictly_public");
    // Fermata's own D1 (FER-0002): a synthetic local id, a placeholder elsewhere.
    expect(config.d1_databases.map((d) => [d.binding, d.database_name, d.database_id])).toEqual([
      ["DB", `polyphony-${COMPONENT}-${env ?? "local"}`, env === undefined ? "00000000-0000-4000-8000-00000fe40002" : `{{fermata-d1-id-${env}}}`],
    ]);
    // The Sign-in mail's binding sends from one address: a .test one locally, the deploy's derived sender elsewhere.
    expect(config.send_email).toEqual([{ name: "SIGN_IN_MAIL", allowed_sender_addresses: [env === undefined ? "sign-in@fermata.test" : "{{sign-in-sender}}"] }]);
    // The safety log (OPS-0005).
    expect(config.r2_buckets).toEqual([{ binding: "SAFETY_LOG", bucket_name: `polyphony-fermata-${env ?? "local"}` }]);
    expect(config.services).toEqual([]);
    expect(config.durable_objects.bindings).toEqual([]);
    expect(config.secrets_store_secrets ?? []).toEqual([]);
  });
});

describe("given staging's committed Turnstile pair (FER-0003 PR 3c, D-267)", () => {
  it("then the sign-in form's staging check accepts it as the test pair, and production's check refuses the same values", () => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), env: "staging" }, { hideWarnings: true });
    // The limits are deploy config (the deploy fills them), so the test supplies them.
    const env = { ...config.vars, FERMATA_SIGN_IN_LIMITS: JSON.stringify({ per_email: SIGN_IN_LIMIT }) };
    const staging = readSignInConfig(env, "staging", "staging.example.test");
    expect(staging.ok && staging.value.check).toEqual({ kind: "test-pair" });
    const production = readSignInConfig(env, "production", "example.test");
    expect(production).toEqual({ ok: false, problems: ["TURNSTILE_SITEKEY", "TURNSTILE_SECRET"] });
  });
});
